<?php
declare(strict_types=1);

// Fixed destinations: this file contains no Firebase, Meta or AI credentials.
const HOSPITAL_PUBLIC_ORIGIN = 'https://atendimentohospitaldeolhos.com.br';
const HOSPITAL_API_ORIGIN = 'https://hospital-atendimento-production.up.railway.app';

function failRequest(int $status, string $message): never
{
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    header('X-Content-Type-Options: nosniff');
    echo json_encode(['error' => $message], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

$requestUri = $_SERVER['REQUEST_URI'] ?? '';
// Keep raw paths unambiguous. Neither a query parameter nor a header can change the upstream.
if (strlen($requestUri) > 4096 || preg_match('/[\x00-\x20\x7f\\\\]/', $requestUri)) {
    failRequest(400, 'Endereço inválido.');
}
$path = explode('?', $requestUri, 2)[0];
if (!preg_match('~^/api/[a-zA-Z0-9/_-]+$~D', $path)) {
    failRequest(404, 'Página não encontrada.');
}
$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
if (!in_array($method, ['GET', 'POST'], true)) {
    header('Allow: GET, POST');
    failRequest(405, 'Método não permitido.');
}
if (!hash_equals(parse_url(HOSPITAL_PUBLIC_ORIGIN, PHP_URL_HOST), strtolower($_SERVER['HTTP_HOST'] ?? ''))) {
    failRequest(403, 'Domínio não permitido.');
}
// The backend retains its own CSRF check. Validate the browser origin here before forwarding it.
if ($method === 'POST' && (($_SERVER['HTTP_ORIGIN'] ?? '') !== HOSPITAL_PUBLIC_ORIGIN
    || !in_array($_SERVER['HTTP_SEC_FETCH_SITE'] ?? 'same-origin', ['same-origin', 'none'], true))) {
    failRequest(403, 'Origem não permitida.');
}
if (!function_exists('curl_init')) {
    failRequest(503, 'Habilite a extensão cURL do PHP na hospedagem.');
}
$stream = $path === '/api/events';
if ($stream && $method !== 'GET') failRequest(405, 'Método não permitido.');
$contentType = $_SERVER['CONTENT_TYPE'] ?? '';
if ($method === 'POST' && !preg_match('~^application/json(?:\s*;|$)~i', $contentType)) {
    failRequest(415, 'Envie os dados em JSON.');
}
$maxBody = 4 * 1024 * 1024;
if ((int) ($_SERVER['CONTENT_LENGTH'] ?? 0) > $maxBody) failRequest(413, 'Arquivo muito grande.');
$body = $method === 'POST' ? file_get_contents('php://input', false, null, 0, $maxBody + 1) : '';
if ($body === false || strlen($body) > $maxBody) failRequest(413, 'Arquivo muito grande.');

ini_set('display_errors', '0');
ini_set('zlib.output_compression', '0');
set_time_limit($stream ? 65 : 35);
if ($stream) {
    while (ob_get_level() > 0) ob_end_clean();
    header('X-Accel-Buffering: no');
    header('X-LiteSpeed-Cache-Control: no-cache');
}
$headers = [
    'Accept: ' . ($stream ? 'text/event-stream' : 'application/json'),
    'Accept-Encoding: identity',
    'Origin: ' . HOSPITAL_API_ORIGIN,
    'Sec-Fetch-Site: same-origin',
];
if ($method === 'POST') $headers[] = 'Content-Type: application/json';
if (isset($_SERVER['HTTP_RANGE'])) {
    if (!preg_match('~^bytes=\d{0,16}-\d{0,16}$~D', $_SERVER['HTTP_RANGE'])) failRequest(416, 'Intervalo de arquivo inválido.');
    $headers[] = 'Range: ' . $_SERVER['HTTP_RANGE'];
}
// Forward only the central's session, never other cookies from the hospital domain.
$session = $_COOKIE['__Host-ho_session'] ?? '';
if (is_string($session) && strlen($session) <= 4096 && preg_match('~^[a-f0-9-]{36}\x7e[^\x00-\x20\x7f;,]+$~D', $session)) {
    $headers[] = 'Cookie: __Host-ho_session=' . $session;
}
$status = 0;
$responseHeaders = [];
$sentHeaders = false;
$sendHeaders = static function () use (&$status, &$responseHeaders, &$sentHeaders, $stream): void {
    if ($sentHeaders) return;
    $sentHeaders = true;
    http_response_code($status ?: 502);
    header('Cache-Control: no-store, no-transform');
    header('X-Content-Type-Options: nosniff');
    header("Content-Security-Policy: default-src 'none'; sandbox; frame-ancestors 'none'");
    foreach ($responseHeaders as [$name, $value]) {
        header($name . ': ' . $value, strtolower($name) !== 'set-cookie');
    }
    if ($stream) header('X-Accel-Buffering: no');
};
$curl = curl_init(HOSPITAL_API_ORIGIN . $requestUri);
curl_setopt_array($curl, [
    CURLOPT_CUSTOMREQUEST => $method,
    CURLOPT_HTTPHEADER => $headers,
    CURLOPT_CONNECTTIMEOUT => 8,
    CURLOPT_TIMEOUT => $stream ? 55 : 28,
    CURLOPT_FOLLOWLOCATION => false,
    CURLOPT_PROTOCOLS => CURLPROTO_HTTPS,
    CURLOPT_SSL_VERIFYPEER => true,
    CURLOPT_SSL_VERIFYHOST => 2,
    CURLOPT_HEADERFUNCTION => static function ($curl, string $line) use (&$status, &$responseHeaders): int {
        if (preg_match('~^HTTP/\S+ (\d{3})~', $line, $match)) {
            $status = (int) $match[1];
            $responseHeaders = [];
        } elseif (str_contains($line, ':')) {
            [$name, $value] = explode(':', $line, 2);
            $name = strtolower(trim($name));
            $value = trim($value);
            if (in_array($name, ['content-type', 'content-disposition', 'content-range', 'accept-ranges', 'retry-after'], true)) {
                $responseHeaders[] = [$name, $value];
            } elseif ($name === 'set-cookie' && str_starts_with($value, '__Host-ho_session=')
                && !preg_match('~;\s*domain\s*=~i', $value)
                && preg_match('~;\s*secure(?:;|$)~i', $value)
                && preg_match('~;\s*httponly(?:;|$)~i', $value)) {
                $responseHeaders[] = ['Set-Cookie', $value];
            }
        }
        return strlen($line);
    },
    CURLOPT_WRITEFUNCTION => static function ($curl, string $chunk) use ($sendHeaders, $stream): int {
        $sendHeaders();
        echo $chunk;
        if ($stream) flush();
        return connection_aborted() ? 0 : strlen($chunk);
    },
]);
if ($method === 'POST') curl_setopt($curl, CURLOPT_POSTFIELDS, $body);
$ok = curl_exec($curl);
if ($ok === false && !$sentHeaders) failRequest(502, 'Não foi possível alcançar o servidor da central. Tente novamente.');
// Bounded SSE connections reconnect automatically; no PHP session or patient data is stored here.
$sendHeaders();
curl_close($curl);
