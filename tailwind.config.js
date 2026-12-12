/** HSE-Hub — Tailwind 정적 빌드 설정 (Tailwind v3.4.17, Play CDN과 동일 버전)
 *
 *  4개 화면(index·edu·risk·jsa)의 인라인 `tailwind.config` 를 그대로 옮긴 것이다.
 *  빌드:  npx tailwindcss@3.4.17 -c tailwind.config.js -i css/tailwind.src.css -o css/tailwind-built.css --minify
 *  (자세한 절차·검증: docs/qa-evidence-2026-12-13-pr8-cdn/report.md §11)
 */
module.exports = {
  content: [
    './index.html', './edu.html', './risk.html', './jsa.html',
    './*.js', './js/*.js',
  ],
  theme: {
    extend: {
      fontFamily: { sans: ['"Noto Sans KR"', 'system-ui', 'sans-serif'] },
      colors: {
        navy: { 700: '#1E293B', 800: '#141E31', 900: '#0F172A', 950: '#080D18' },
        safety: { 500: '#F59E0B', 600: '#EA580C' },
        env: { 500: '#10B981', 600: '#059669' },
      },
    },
  },
};
