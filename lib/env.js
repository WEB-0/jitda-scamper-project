// 서버를 직접 띄울 때 .env 파일이 있으면 읽어 들인다. 다른 모듈보다 먼저 불러와야 한다.
try {
  process.loadEnvFile?.();
} catch {
  // .env가 없으면 이미 설정된 환경 변수만 쓴다.
}
