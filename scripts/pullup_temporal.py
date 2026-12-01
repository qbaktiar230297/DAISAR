"""Offline sequence models for the pull-up training CLI."""

import sys
import warnings

import joblib
import numpy as np
import torch
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import average_precision_score, roc_auc_score
from sklearn.model_selection import LeaveOneGroupOut
from torch import nn

STEPS = 16
CHANNELS = 8
SEEDS = (173, 325)
EPOCHS = 32
TARGET_FALSE_ACCEPT_RATE = 0.10


def temporal_features(points, summary, frame_signals):
    """Keep the order of joint signals and avoid filling long occlusions."""
    signals = np.asarray([frame_signals(pose) for pose in points], dtype=np.float32)
    positions = np.linspace(0, len(points) - 1, STEPS)
    window = np.full((CHANNELS, STEPS), np.nan, dtype=np.float32)
    for channel, signal in enumerate(signals.T):
        valid = np.flatnonzero(np.isfinite(signal))
        if len(valid) < 2:
            continue
        sampled = np.interp(positions, valid, signal[valid], left=np.nan, right=np.nan)
        for left, right in zip(valid[:-1], valid[1:]):
            if right - left > max(2, 0.20 * len(points)):
                sampled[(positions > left) & (positions < right)] = np.nan
        window[channel] = sampled
    return np.concatenate((summary, window.ravel()))


def fit_normalizer(windows):
    with warnings.catch_warnings():
        # A fold can contain no visible points for a particular geometry channel.
        warnings.filterwarnings("ignore", message="All-NaN slice encountered", category=RuntimeWarning)
        low, middle, high = np.nanquantile(windows, [0.25, 0.50, 0.75], axis=(0, 2), keepdims=True)
    center = np.nan_to_num(middle, nan=0.0)
    scale = np.maximum(np.nan_to_num(high - low, nan=1.0), 0.05)
    return center.astype(np.float32), scale.astype(np.float32)


def normalize(windows, center, scale):
    position = np.nan_to_num(np.clip((windows - center) / scale, -5, 5), nan=0.0)
    delta = np.clip(np.diff(windows, axis=2, prepend=windows[:, :, :1]) / scale, -3, 3)
    return np.concatenate((position, np.nan_to_num(delta, nan=0.0)), axis=1)


class TemporalClassifier(nn.Module):
    def __init__(self):
        super().__init__()
        width = 24
        self.input = nn.Conv1d(CHANNELS * 2, width, 1)
        self.blocks = nn.ModuleList(
            nn.Sequential(
                nn.Conv1d(width, width, 3, padding=dilation, dilation=dilation),
                nn.GroupNorm(4, width), nn.GELU(), nn.Dropout(0.15),
            )
            for dilation in (1, 2, 4)
        )
        self.head = nn.Sequential(nn.Linear(width * 2, width), nn.GELU(), nn.Dropout(0.2), nn.Linear(width, 1))

    def forward(self, sequence):
        x = self.input(sequence)
        for block in self.blocks:
            x = x + block(x)
        return self.head(torch.cat((x.mean(dim=-1), x.amax(dim=-1)), dim=1)).squeeze(1)


def fit_neural(features, labels):
    x = torch.from_numpy(features)
    y = torch.from_numpy(labels.astype(np.float32))
    positive_weight = (len(labels) - labels.sum()) / labels.sum()
    objective = nn.BCEWithLogitsLoss(pos_weight=torch.tensor(positive_weight, dtype=torch.float32))
    models = []
    for seed in SEEDS:
        torch.manual_seed(seed)
        model = TemporalClassifier()
        optimizer = torch.optim.AdamW(model.parameters(), lr=0.001, weight_decay=0.02)
        schedule = torch.optim.lr_scheduler.CosineAnnealingLR(optimizer, EPOCHS, eta_min=0.0001)
        for _ in range(EPOCHS):
            for indices in torch.randperm(len(y)).split(64):
                batch = x[indices]
                batch = batch + 0.035 * torch.randn_like(batch)
                optimizer.zero_grad(set_to_none=True)
                loss = objective(model(batch), y[indices])
                loss.backward()
                optimizer.step()
            schedule.step()
        models.append(model.eval())
    return models


def fit_linear(features, labels):
    model = LogisticRegression(class_weight="balanced", C=0.05, max_iter=1000)
    return model.fit(features.reshape(len(labels), -1), labels)


def predict_linear(model, features):
    return model.predict_proba(features.reshape(len(features), -1))[:, 1]


def predict_neural(models, features):
    with torch.inference_mode():
        x = torch.from_numpy(features)
        return torch.stack([model(x).sigmoid() for model in models]).mean(dim=0).numpy()


def fit_features(train, labels, fit):
    center, scale = fit_normalizer(train)
    return fit(normalize(train, center, scale), labels), center, scale


def probability_for_split(windows, labels, train, test, fit, predict):
    model, center, scale = fit_features(windows[train], labels[train], fit)
    return predict(model, normalize(windows[test], center, scale))


def held_out_threshold(windows, labels, groups, fit, predict):
    # Calibrate on internal out-of-recording predictions, never on the external test group.
    predictions = np.empty(len(labels))
    for train, test in LeaveOneGroupOut().split(windows, labels, groups):
        if np.unique(labels[train]).size != 2:
            raise ValueError("Temporal calibration requires both classes in every inner training split")
        predictions[test] = probability_for_split(windows, labels, train, test, fit, predict)
    return float(np.quantile(predictions[labels == 0], 1 - TARGET_FALSE_ACCEPT_RATE, method="higher"))


def quality_metrics(labels, probabilities, accepted, score):
    return score(labels, accepted) | {
        "false_accept_rate": round(float(np.mean(accepted[labels == 0])), 4),
        "standard_recall": round(float(np.mean(accepted[labels == 1])), 4),
        "roc_auc": round(float(roc_auc_score(labels, probabilities)), 4),
        "average_precision": round(float(average_precision_score(labels, probabilities)), 4),
    }


def evaluate_temporal(features, labels, groups, score, output):
    torch.set_num_threads(1)
    windows = features.reshape(len(labels), CHANNELS, STEPS).astype(np.float32)
    candidates = {
        "ordered_logistic": (fit_linear, predict_linear),
        "temporal_cnn": (fit_neural, predict_neural),
    }
    report = {}
    for name, (fit, predict) in candidates.items():
        probabilities = np.empty(len(labels))
        conservative = np.zeros(len(labels), dtype=bool)
        splits = {}
        for train, test in LeaveOneGroupOut().split(windows, labels, groups):
            group = groups[test][0]
            print(f"{name}: evaluate on {group}", file=sys.stderr, flush=True)
            threshold = held_out_threshold(windows[train], labels[train], groups[train], fit, predict)
            prob = probability_for_split(windows, labels, train, test, fit, predict)
            probabilities[test] = prob
            conservative[test] = prob > threshold
            splits[group] = {
                "threshold": round(threshold, 4),
                "fixed_half": quality_metrics(labels[test], prob, prob >= 0.5, score),
                "calibrated": quality_metrics(labels[test], prob, conservative[test], score),
            }
        report[name] = {
            "fixed_half": quality_metrics(labels, probabilities, probabilities >= 0.5, score),
            "calibrated": quality_metrics(labels, probabilities, conservative, score),
            "held_out": splits,
        }
        threshold = held_out_threshold(windows, labels, groups, fit, predict)
        model, center, scale = fit_features(windows, labels, fit)
        if name == "ordered_logistic":
            joblib.dump({"estimator": model, "center": center, "scale": scale, "threshold": threshold},
                        output / "ordered_logistic.joblib")
        else:
            torch.save({"state_dicts": [item.state_dict() for item in model], "center": torch.from_numpy(center),
                        "scale": torch.from_numpy(scale), "threshold": threshold, "steps": STEPS,
                        "channels": CHANNELS, "version": 1}, output / "temporal_cnn.pt")
        report[name]["refit_threshold"] = round(threshold, 4)
    return {
        "steps": STEPS, "epochs": EPOCHS, "seeds": SEEDS, "torch": str(torch.__version__),
        "target_calibration_false_accept_rate": TARGET_FALSE_ACCEPT_RATE, "models": report,
    }
