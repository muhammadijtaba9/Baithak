<?php
declare(strict_types=1);

/**
 * Validates that an email has valid syntax, is not a known disposable domain,
 * and (when DNS is available) resolves an MX or A record.
 */
function validateRealEmail(string $email): array {
    $email = strtolower(trim($email));
    if (!filter_var($email, FILTER_VALIDATE_EMAIL)) {
        return [false, 'Please enter a valid email address.'];
    }
    $parts = explode('@', $email, 2);
    $domain = $parts[1] ?? '';
    if ($domain === '' || !str_contains($domain, '.')) {
        return [false, 'Email domain is invalid.'];
    }

    $blockedDomains = [
        'mailinator.com', 'tempmail.com', '10minutemail.com', 'guerrillamail.com',
        'yopmail.com', 'throwawaymail.com', 'fakeinbox.com', 'trashmail.com',
        'example.com', 'example.org', 'example.net', 'test.com', 'invalid'
    ];
    if (in_array($domain, $blockedDomains, true)) {
        return [false, 'Disposable or placeholder email domains are not allowed.'];
    }

    // Verify domain can receive mail when DNS resolution is available
    $dnsWorks = @checkdnsrr('gmail.com', 'MX');
    if ($dnsWorks && !@checkdnsrr($domain, 'MX') && !@checkdnsrr($domain, 'A')) {
        return [false, 'Email domain does not have a valid mail server (MX/DNS record).'];
    }

    return [true, ''];
}

/**
 * Sends a verification code via SMTP if configured in .env, or writes it to
 * storage/mail_outbox.log in local mode when SMTP credentials are absent.
 */
function deliverEmail(string $toEmail, string $toName, string $subject, string $body, string $code = ''): array {
    $smtpHost = (string)env('SMTP_HOST', '');
    $smtpPort = (int)env('SMTP_PORT', 587);
    $smtpUser = (string)env('SMTP_USER', '');
    $smtpPass = (string)env('SMTP_PASS', '');
    $fromEmail = (string)env('SMTP_FROM', $smtpUser !== '' ? $smtpUser : 'no-reply@baithak.app');
    $fromName = (string)env('APP_NAME', 'Baithak');

    if ($smtpHost !== '' && $smtpUser !== '' && $smtpPass !== '') {
        $sent = smtpSendMail($smtpHost, $smtpPort, $smtpUser, $smtpPass, $fromEmail, $fromName, $toEmail, $subject, $body);
        if ($sent[0]) {
            return ['ok' => true, 'delivery' => 'smtp'];
        }
        return ['ok' => false, 'error' => 'Failed to send email: ' . $sent[1]];
    }

    // Local development fallback outbox (server-side only, never exposed over HTTP)
    $storageDir = baithakStorageDir();
    $entry = sprintf(
        "[%s] TO: %s <%s> | SUBJECT: %s | CODE: %s\n",
        date('c'),
        $toName,
        $toEmail,
        $subject,
        $code
    );
    @file_put_contents($storageDir . '/mail_outbox.log', $entry, FILE_APPEND | LOCK_EX);

    return ['ok' => true, 'delivery' => 'outbox'];
}

function sendVerificationEmail(string $toEmail, string $toName, string $code): array {
    $subject = 'Your Baithak verification code: ' . $code;
    $body = "Assalam-o-Alaikum {$toName},\r\n\r\n"
        . "Your Baithak account verification code is: {$code}\r\n"
        . "This code expires in 10 minutes.\r\n\r\n"
        . "If you did not request this, you can safely ignore this email.\r\n";
    return deliverEmail($toEmail, $toName, $subject, $body, $code);
}

function sendPasswordResetEmail(string $toEmail, string $toName, string $code): array {
    $subject = 'Reset your Baithak password: ' . $code;
    $body = "Assalam-o-Alaikum {$toName},\r\n\r\n"
        . "Your Baithak password reset code is: {$code}\r\n"
        . "This code expires in 10 minutes.\r\n\r\n"
        . "If you did not request a password reset, you can safely ignore this email.\r\n";
    return deliverEmail($toEmail, $toName, $subject, $body, $code);
}

function sendEmailChangeCode(string $toEmail, string $toName, string $code): array {
    $subject = 'Confirm your new Baithak email: ' . $code;
    $body = "Assalam-o-Alaikum {$toName},\r\n\r\n"
        . "Your Baithak email change verification code is: {$code}\r\n"
        . "This code expires in 10 minutes.\r\n\r\n"
        . "If you did not request this change, please ignore this email.\r\n";
    return deliverEmail($toEmail, $toName, $subject, $body, $code);
}

function smtpSendMail(
    string $host,
    int $port,
    string $user,
    string $pass,
    string $fromEmail,
    string $fromName,
    string $toEmail,
    string $subject,
    string $body
): array {
    $scheme = ($port === 465) ? 'ssl://' : 'tcp://';
    $fp = @stream_socket_client($scheme . $host . ':' . $port, $errno, $errstr, 8);
    if (!$fp) {
        return [false, "SMTP connect failed: $errstr ($errno)"];
    }
    stream_set_timeout($fp, 8);

    $read = function () use ($fp): string {
        $resp = '';
        while ($line = fgets($fp, 515)) {
            $resp .= $line;
            if (strlen($line) < 4 || $line[3] === ' ') break;
        }
        return $resp;
    };
    $cmd = function (string $c, string $expect) use ($fp, $read): array {
        fwrite($fp, $c . "\r\n");
        $r = $read();
        return [str_starts_with($r, $expect), trim($r)];
    };

    $greet = $read();
    if (!str_starts_with($greet, '220')) {
        fclose($fp);
        return [false, $greet];
    }

    [$ok, $r] = $cmd('EHLO localhost', '250');
    if (!$ok) { fclose($fp); return [false, $r]; }

    if ($port !== 465 && str_contains($r, 'STARTTLS')) {
        [$ok, $r] = $cmd('STARTTLS', '220');
        if (!$ok || !@stream_socket_enable_crypto($fp, true, STREAM_CRYPTO_METHOD_TLS_CLIENT)) {
            fclose($fp);
            return [false, 'STARTTLS failed: ' . $r];
        }
        [$ok, $r] = $cmd('EHLO localhost', '250');
        if (!$ok) { fclose($fp); return [false, $r]; }
    }

    [$ok, $r] = $cmd('AUTH LOGIN', '334');
    if (!$ok) { fclose($fp); return [false, $r]; }
    [$ok, $r] = $cmd(base64_encode($user), '334');
    if (!$ok) { fclose($fp); return [false, $r]; }
    [$ok, $r] = $cmd(base64_encode($pass), '235');
    if (!$ok) { fclose($fp); return [false, $r]; }

    [$ok, $r] = $cmd("MAIL FROM:<{$fromEmail}>", '250');
    if (!$ok) { fclose($fp); return [false, $r]; }
    [$ok, $r] = $cmd("RCPT TO:<{$toEmail}>", '250');
    if (!$ok) { fclose($fp); return [false, $r]; }
    [$ok, $r] = $cmd('DATA', '354');
    if (!$ok) { fclose($fp); return [false, $r]; }

    $headers = "From: {$fromName} <{$fromEmail}>\r\n"
        . "To: <{$toEmail}>\r\n"
        . "Subject: {$subject}\r\n"
        . "MIME-Version: 1.0\r\n"
        . "Content-Type: text/plain; charset=UTF-8\r\n\r\n";
    fwrite($fp, $headers . $body . "\r\n.\r\n");
    $dataResp = $read();
    $cmd('QUIT', '221');
    fclose($fp);

    return [str_starts_with($dataResp, '250'), $dataResp];
}
