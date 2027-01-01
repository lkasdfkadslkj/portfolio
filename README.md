# 포트폴리오와 블로그

`main`에 올리면 5분쯤 뒤 사이트에 나타납니다.

- `www/` - 입구(`/`), 포트폴리오(`/portfolio/`), 자동 갱신 점검 결과(`/asm/`)
- `blog/` - 블로그 글 목록, 글 상세, RSS(`/rss.xml`)

서버는 이 두 폴더의 완성된 파일만 가져가고 실행하지 않습니다. `www/asm/`은 자동으로 만들어 덮어쓰는 폴더라 손으로 수정하지 않습니다.

## 문구·프로젝트·블로그 글 편집하기

1. **공통 문구·링크 바꾸기**: `src/site.json`의 `(이곳에 ...)` 자리를 원하는 문구로 수정합니다.
2. **프로젝트 추가하기**:
   - `src/templates/project-security.md`(정보보안 메인) 또는 `src/templates/project-side.md`(우측 `Side / Lab`)를 `src/projects/<영문-슬러그>.md`로 복사합니다.
   - `draft: true` 줄을 지우거나 `false`로 바꾸면 빌드 시 목록과 상세 페이지가 자동 생성됩니다. `true`와 `false`가 아닌 값이나 모르는 설정 이름이 있으면 빌드가 멈춥니다.
   - `draft: true`는 사이트에서만 숨깁니다. 초안 파일을 커밋해 올리면 이 공개 저장소에서 누구나 읽을 수 있습니다.
   - 서식의 `(이곳에 ...)`를 채우지 않고 남기면 검사(`check.mjs`)가 실패합니다.
   - 정렬: `order`를 비워 두면 `year`에 적은 기간(`2026.11 - 2027.01`, `2026.12 - 현재`, `2026-03 ~ 2026-06` 등)의 끝 연·월 최신순(진행 중 최상단)으로 자동 정렬됩니다. 순서를 직접 고정하고 싶은 프로젝트에만 `order: 1`처럼 숫자를 적습니다.
   - 제목 오른쪽 버튼: `serviceUrl`(서비스 링크), `releaseUrl`(릴리즈·다운로드 링크), `repoUrl`(GitHub 링크)을 채우면 프로젝트 상세 제목 오른쪽에 버튼이 자동으로 표시됩니다. 버튼 문구는 `serviceLabel`, `releaseLabel`로 바꿀 수 있습니다.
   - 취미 프로젝트에 `externalUrl`을 적으면 상세 페이지 대신 해당 주소로 바로 이동합니다.
3. **블로그 글 추가하기**:
   - `src/templates/post.md`를 `src/posts/<영문-슬러그>.md`로 복사하고 `draft: true`를 지웁니다.
   - `topic` 값에 따라 좌측 `Topics` 필터와 `blog/rss.xml`이 자동 갱신됩니다.
4. **이미지 넣기 (선택)**:
   - 포트폴리오용 이미지는 `src/media/www/`에, 블로그용 이미지는 `src/media/blog/`에 두면 빌드 시 각각 `/assets/media/`로 복사됩니다.

## 빌드 · 검사 · 로컬 미리보기

```bash
# 1. 마크다운과 공통 에셋으로 www/ 와 blog/ 생성 (www/asm/은 유지)
node scripts/build.mjs

# 2. 서버 파일 규칙(확장자·크기·개수) · CSP · 동선 분리 검사
node scripts/check.mjs

# 3. 실제 서버와 동일한 CSP 헤더로 로컬 미리보기 (로컬 전용 웹 편집기 포함)
#    입구/포트폴리오: http://127.0.0.1:15201/  (/portfolio/)
#    블로그:          http://127.0.0.1:15202/
#    화면 오른쪽 아래 "로컬 편집" 버튼으로 원본 .md / site.json을 바로 고치고 저장(Cmd+S)할 수 있습니다.
#    편집기 코드는 www/ · blog/ 배포 폴더에 전혀 포함되지 않습니다.
node scripts/preview.mjs
```

## 서버가 거부하는 파일 규칙

아래에 해당하는 것이 하나라도 있으면 서버는 그 버전 전체를 받지 않고 전에 받은 것을 계속 보여줍니다.

- `www/index.html`이나 `blog/index.html`이 없음
- 점(`.`)으로 시작하는 이름, 바로가기(심볼릭 링크), 하위 저장소
- 허용 확장자(`html css js mjs json xml txt webmanifest pdf png jpg jpeg gif webp avif svg ico woff woff2`) 외 파일
- 단일 파일 10MB 초과, 전체 50MB 또는 2,000개 초과
