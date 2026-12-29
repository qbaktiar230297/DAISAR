<?php
declare(strict_types=1);

final class Mail
{
    public static function configured(): bool
    {
        return (bool)getenv('SMTP_HOST') && is_file(__DIR__ . '/vendor/phpmailer/PHPMailer.php');
    }

    public static function sendCode(string $to, string $name, string $code, string $kind): void
    {
        if (!self::configured()) throw new DomainException('Отправка почты не настроена на сервере', 503);
        require_once __DIR__ . '/vendor/phpmailer/Exception.php';
        require_once __DIR__ . '/vendor/phpmailer/SMTP.php';
        require_once __DIR__ . '/vendor/phpmailer/PHPMailer.php';
        $mail = new PHPMailer\PHPMailer\PHPMailer(true);
        try {
            $mail->isSMTP();
            $mail->Host = (string)getenv('SMTP_HOST');
            $port = (int)(getenv('SMTP_PORT') ?: 587);
            $mail->Port = $port;
            $mail->Timeout = 15;
            $mail->SMTPAutoTLS = true;
            $secure = getenv('SMTP_SECURE');
            $mail->SMTPSecure = ($secure === 'true' || ($secure === false && $port === 465)) ? PHPMailer\PHPMailer\PHPMailer::ENCRYPTION_SMTPS : PHPMailer\PHPMailer\PHPMailer::ENCRYPTION_STARTTLS;
            $user = getenv('SMTP_USER');
            if ($user !== false && $user !== '') {
                $mail->SMTPAuth = true;
                $mail->Username = $user;
                $mail->Password = (string)(getenv('SMTP_PASS') ?: '');
            }
            $from = (string)(getenv('MAIL_FROM') ?: $user ?: 'noreply@daisar.kz');
            $app = (string)(getenv('APP_NAME') ?: 'DAISAR');
            $mail->CharSet = 'UTF-8';
            $mail->setFrom($from, $app);
            $mail->addAddress($to, $name);
            $mail->Subject = $app . ': ' . ($kind === 'reset' ? 'код восстановления пароля' : 'подтверждение e-mail');
            $mail->Body = 'Здравствуйте, ' . $name . "!\n\n" . ($kind === 'reset' ? 'Код для восстановления пароля: ' : 'Код подтверждения e-mail: ') . $code . "\nОн действует 15 минут. Если вы не запрашивали это действие, проигнорируйте письмо.\n\n" . $app;
            $mail->send();
        } catch (Throwable $error) {
            throw new DomainException('Не удалось отправить письмо. Попробуйте позже или обратитесь в кадровую службу.', 502);
        }
    }
}
