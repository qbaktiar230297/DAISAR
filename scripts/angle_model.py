"""Small quadratic model shared by train-squats.py and train-pushups.py: fit, predict, write the numbers into a JS file."""

import re

import numpy as np
from sklearn.linear_model import RidgeCV
from sklearn.preprocessing import PolynomialFeatures, StandardScaler


def fit(rows, angles):
    """Quadratic ridge regression, returned as plain numbers for the browser."""
    scale = StandardScaler().fit(rows)
    terms = PolynomialFeatures(2, include_bias=False)
    values = terms.fit_transform(scale.transform(rows))
    second = StandardScaler().fit(values)
    ridge = RidgeCV(np.logspace(-1, 4, 10)).fit(second.transform(values), angles)
    weights = ridge.coef_ / second.scale_
    return dict(mean=scale.mean_, scale=scale.scale_, bias=float(ridge.intercept_ - weights @ second.mean_), powers=terms.powers_, weights=weights,
                low=np.percentile(rows, 0.2, axis=0), high=np.percentile(rows, 99.8, axis=0))


def predict(model, rows):
    z = (np.clip(rows, model["low"], model["high"]) - model["mean"]) / model["scale"]
    return model["bias"] + sum(w * np.prod(z ** power, axis=1) for w, power in zip(model["weights"], model["powers"]))


def script(model, author, people, count):
    numbers = lambda values, digits=4: "[" + ", ".join(f"{value:.{digits}f}" for value in values) + "]"
    terms = ", ".join(f"[{', '.join(str(i) for i, power in enumerate(powers) for _ in range(power))}, {weight:.4f}]" for powers, weight in zip(model["powers"], model["weights"]))
    return "\n".join([
        f"// <weights> записывает scripts/{author}, руками не менять", "const WEIGHTS = {",
        f"  people: {people}, repetitions: {count},",
        f"  mean: {numbers(model['mean'])}, scale: {numbers(model['scale'])},",
        f"  low: {numbers(model['low'], 3)}, high: {numbers(model['high'], 3)},",
        f"  bias: {model['bias']:.4f},", f"  terms: [{terms}],", "};", "// </weights>"])


def write(path, text):
    """Replace the <weights> block of a JS model."""
    replaced, found = re.subn(r"// <weights>.*?// </weights>", lambda _: text, path.read_text(encoding="utf-8"), flags=re.S)
    if not found:
        raise SystemExit(f"no <weights> block in {path}")
    path.write_text(replaced, encoding="utf-8", newline="\n")
    print("written", path)
