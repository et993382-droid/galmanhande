import { defineConfig, loadEnv } from 'vite';
import { genrankLivePlugin } from './scripts/genrank-live-proxy.mjs';

// GitHub Pages(프로젝트 페이지 /galmanhande/)와 로컬 file·preview 모두에서 열리도록 상대 경로 base.
// 빌드 산출물은 docs/에 커밋해 Pages 'main /docs' 배포와 Actions 워크플로 둘 다 지원한다.
//
// 라이브 API 프록시: `npm run dev` / `npm run preview` 때만 .env의 GENRANK_API_KEY로
// Vite 서버가 GenRank API를 대신 호출한다(/__genrank/*). 키는 클라이언트 번들에 절대 넣지 않는다
// (VITE_ 접두사 이름을 쓰지 않는다). 빌드(`npm run build`)는 정적 스냅샷만 포함한다.
export default defineConfig(({ command, mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  return {
    base: './',
    plugins: [genrankLivePlugin(env, { serve: command === 'serve' })],
    build: {
      outDir: 'docs',
      emptyOutDir: true,
      target: 'es2020',
    },
  };
});
