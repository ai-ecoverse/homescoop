export const NOECHO_SETTLE_MS = 300;

export const CHAIN = /depth=1 O=homescoop, CN=throwaway test CA\r\nverify return:1\r\ndepth=0 CN=tls\.test\r\nverify return:1\r\n/;

export function passPhraseSteps(phrase) {
  return [
    { expect: 'Enter PEM pass phrase:', sleepMs: NOECHO_SETTLE_MS },
    { write: `${phrase}\r` },
    { expect: 'Verifying - Enter PEM pass phrase:', sleepMs: NOECHO_SETTLE_MS },
    { write: `${phrase}\r` },
  ];
}

export function sClientWwwSteps() {
  return [
    { expect: 'depth=0 CN=tls\\.test\\r\\nverify return:1\\r\\n' },
    { write: 'GET / HTTP/1.0\r' },
    { write: '\r', sleepMs: 200 },
    { expect: 'Ciphers supported in s_server binary' },
  ];
}
