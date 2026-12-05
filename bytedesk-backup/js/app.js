// 이전 버전 막기 — 바이트데스크는 https://matkang.github.io/bytedesk/ 로 옮겼음
// (예전 앱이 '새 버전 확인'으로 이 파일을 읽으면 아래 버전이 더 높아서 새로고침 → 안내 화면으로 바뀜)
const VERSION = '9.9.9';
const NEW_URL = 'https://matkang.github.io/bytedesk/';
// 예전 화면이 저장본으로 열렸으면 안내 화면으로 갈아끼움
if (!document.getElementById('moved')) {
  if (!document.querySelector('link[href="moved.css"]')) {
    const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = 'moved.css'; document.head.appendChild(l);
  }
  document.body.innerHTML = `<main class="moved" id="moved"><img class="ic" src="icons/icon-192.png" alt=""><h1>이전 버전이에요</h1>
    <p>바이트데스크가 새 주소로 옮겼어요.<br>이 앱은 더 이상 쓸 수 없어요.</p>
    <a class="go" href="${NEW_URL}">새 바이트데스크 열기</a><p class="url">${NEW_URL}</p>
    <ol><li>위 버튼으로 새 주소를 사파리에서 열어요.</li><li>공유 버튼 → <b>홈 화면에 추가</b>를 눌러요.</li><li>새 앱에서 같은 계정으로 로그인해요.</li><li>이 예전 아이콘은 길게 눌러 지워도 돼요.</li></ol>
    <p class="safe">포지션·오토·모의 계좌·거래 기록·텔레그램은 서버에 그대로 있어요.<br>실전 오토도 서버에서 계속 돌고 있어요.</p></main>`;
}
// 예전 앱의 서비스워커를 새것(sw.js = 정리용)으로 바꾸게 함
if ('serviceWorker' in navigator) navigator.serviceWorker.getRegistration().then((r) => r && r.update()).catch(() => {});
export {};
