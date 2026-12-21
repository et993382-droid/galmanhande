import { defineConfig } from 'vite';

// GitHub Pages(프로젝트 페이지 /galmanhande/)와 로컬 file·preview 모두에서 열리도록 상대 경로 base.
// 빌드 산출물은 docs/에 커밋해 Pages 'main /docs' 배포와 Actions 워크플로 둘 다 지원한다.
export default defineConfig({
  base: './',
  build: {
    outDir: 'docs',
    emptyOutDir: true,
    target: 'es2020',
  },
});
