# lite-image SPEC

작성일: 2026-12-11
상태: 1단계(1–14절)·2단계(15절)·3단계(16절) 구현·배포 완료
참고: 개발용 확인 페이지 `qa/fixtures.html`, `qa/inspect.html`은 배포본에서 제거했다(2026-12-11). 아래 QA 절의 해당 도구 언급은 설계 당시 기록이며, 수치 검증은 스크래치 폴더의 임시 스크립트와 `node --test`로 한다.
범위:
- 1단계(1–14절): 이미지 형식 변환, 재압축, 리사이즈, 목표 용량 맞추기.
- 2단계(15절): 사진 편집(자르기, 회전·뒤집기·수평 맞추기, 조정, 필터 프리셋). 1–14절의 내용은 15절이 명시적으로 바꾸는 부분 말고는 그대로 유효하다.
- 3단계(16절): PNG 색 수 줄이기, 결과를 클립보드로 복사, 편집을 다른 이미지에 적용, 용도별 프리셋. 1–15절의 내용은 16절이 명시적으로 바꾸는 부분 말고는 그대로 유효하다.

## 1. 목표와 원칙

- 브라우저 안에서 여러 장의 이미지를 JPEG(MozJPEG), WebP, AVIF, PNG(OxiPNG)로 바꾸고 용량을 줄인다.
- 이미지는 서버로 보내지 않는다. 네트워크 요청은 정적 파일(html/js/css/wasm) 로드뿐이다. 분석·추적 스크립트를 넣지 않는다.
- 배포: GitHub Pages, 하위 경로 `/lite-image/`. 모든 경로는 상대 경로(`./js/...`, `new URL('./x', import.meta.url)`). 루트 절대 경로(`/c/...`)를 쓰지 않는다.
- 빌드 단계 없음. ES modules를 그대로 서비스한다. vendor 파일은 개발 시 스크립트로 한 번 복사해 저장소에 커밋한다(배포 시 빌드가 아님).
- 한국어 UI, 다크모드(`prefers-color-scheme` + 수동 전환), 단일 페이지.
- 참고 대상은 squoosh.app(Apache-2.0)의 동작·흐름뿐이다. 이름·로고·문구·화면 디자인은 쓰지 않고 자체 디자인으로 만든다.

## 2. 조사 결과: squoosh.app 실제 동작

조사 방법: REA `capture_browser_scenario`로 https://squoosh.app 첫 화면 로드(네트워크 17건)를 관찰했다. 데모 이미지를 눌러 코덱 로딩까지 보는 두 번째 시나리오는 도구가 응답 없이 시간 초과되어 결과를 얻지 못했다. 그래서 코덱·옵션 구조는 첫 화면에서 lazy load되는 `c/Compress-*.js` 번들을 받아 정적으로 읽어 확인했다(실행하지 않음). 아래에서 "확인"은 관찰·번들 문자열로 확인한 것, "추정"은 공개 소스 지식에 기댄 것이다.

| 항목 | squoosh 동작 | 근거 |
|---|---|---|
| 첫 화면 | 문서 1개, 데모 이미지 4장, 소형 SVG 아이콘, `Compress-*.js`·`util-*.js`·`idb-keyval-*.js`·`sw-bridge-*.js` 스크립트, manifest, Google Analytics | 확인(네트워크) |
| 응답 헤더 | `cross-origin-opener-policy`, `cross-origin-embedder-policy`를 보낸다 → crossOriginIsolated → SharedArrayBuffer·멀티스레드 wasm 사용 가능 | 확인(헤더 이름) |
| 입력 | 파일 선택, 드래그앤드롭, 붙여넣기, 데모 이미지. 한 번에 1장 | 확인(데모) / 추정(나머지) |
| 디코딩 | `createImageBitmap` 우선, 없으면 `<img>` 경유. 브라우저가 못 읽는 형식(avif, jxl, webp, qoi, wp2)은 wasm 디코더로 | 확인(번들의 `avifDecode`, `jxlDecode`, `webpDecode` 등과 `createImageBitmap in self` 분기) |
| 인코더 목록 | AVIF, Browser GIF/JPEG/PNG(canvas), JPEG XL, MozJPEG, OxiPNG, QOI, WebP, WebP2 | 확인(코덱 레지스트리) |
| 기본 옵션 | MozJPEG quality 75·progressive·optimize_coding / WebP quality 75·method 4 / AVIF quality 50·speed 6·subsample 1 / OxiPNG level 2·interlace false | 확인(`defaultOptions`) |
| 옵션 UI | 형식별 품질 슬라이더, "Effort"(OxiPNG level 0–6, WebP method, AVIF effort), 접이식 고급 설정(알파 품질, 서브샘플링 등) | 확인 |
| 리사이즈 | 방법 triangle/catrom/mitchell/lanczos3/hqx(wasm) + 브라우저 리사이즈, `fitMethod` stretch/contain, premultiply, linearRGB, 비율 유지(`maintainAspect`), 프리셋 배율 | 확인 |
| 기타 전처리 | quantize(팔레트 축소, maxNumColors 256, dither), rotate | 확인 |
| Worker 구조 | 패널마다 WorkerBridge 1개. `new Worker('/c/features-worker-*.js')` + Comlink `wrap`. 호출을 Promise 큐로 직렬화하고, 취소(AbortSignal) 시 worker를 `terminate()`, 작업이 끝나고 10초 동안 쉬면 worker를 종료 | 확인(`_queue`, `_terminateWorker`, `setTimeout(...,1e4)`) |
| Worker 메서드 | avifDecode, jxlDecode, qoiDecode, webpDecode, wp2Decode, avifEncode, jxlEncode, mozjpegEncode, oxipngEncode, qoiEncode, webpEncode, wp2Encode, rotate, quantize, resize | 확인 |
| 캔버스 인코딩 | `putImageData` 후 `canvas.toBlob(type, quality)`, 없으면 `toDataURL`을 Blob으로 | 확인 |
| 비교 UI | 좌/우 두 패널이 각자 코덱 설정을 갖고(왼쪽 기본은 "Original Image"), `two-up` 분할 슬라이더 + `pinch-zoom` 확대/이동, 확대 배율 % 입력 | 확인 |
| 크기 표시 | 패널 아래에 결과 크기(B/kB/MB 단위)와 원본 대비 증감 %, 다운로드 버튼 | 확인(단위 배열, 다운로드 핸들러) |
| 다운로드 | `<a href=blobURL download=파일명>`. 다운로드 시 원본/결과 kB 비율을 analytics로 보냄 | 확인 |
| 기타 | 서비스워커(오프라인·공유 대상), 설정 저장에 IndexedDB(idb-keyval) | 확인(스크립트 이름) / 추정(용도) |

## 3. squoosh와 우리 설계의 차이

| 항목 | squoosh | lite-image |
|---|---|---|
| 입력 장수 | 1장 | 여러 장(목록), 같은 설정을 일괄 적용 |
| 비교 | 두 인코딩 설정끼리 비교 | 원본 ↔ 결과 1쌍 비교(분할 슬라이더). 확대/이동은 1단계 범위 밖 |
| 형식 | 10여 종 | JPEG·WebP·AVIF·PNG 4종 |
| 스레드 | COOP/COEP로 멀티스레드 wasm | GitHub Pages는 헤더를 못 바꾸므로 단일 스레드 wasm만. 멀티스레드 파일은 vendor에 넣지 않는다 |
| Worker | 패널마다 1개, Comlink RPC | 모듈 Worker 1개, 자체 postMessage 프로토콜(의존성 없음). 취소·10초 유휴 시 종료 방식은 따른다 |
| 목표 용량 | UI에 없음(WebP 내부 target_size만 있음) | "목표 용량(KB)" 모드: 품질 이분 탐색 |
| 전처리 | 리사이즈 여러 방법, 팔레트 축소, 회전 | 리사이즈(lanczos3 고정, 축소만)만 |
| 일괄 다운로드 | 없음 | 무압축(store) zip 1개 |
| PWA/분석 | 서비스워커, Google Analytics | 둘 다 없음 |
| 언어 | 영어 | 한국어 |

## 4. 화면 구성

단일 페이지, 위에서 아래로(넓은 화면에서는 2단: 왼쪽 목록·설정, 오른쪽 비교 뷰).

1. 머리글: 서비스 이름 "lite-image", 한 줄 설명("이미지는 이 브라우저 밖으로 나가지 않습니다"), 테마 전환 버튼(자동/밝게/어둡게).
2. 입력 영역(드롭존): 이미지가 없을 때는 크게, 있을 때는 얇은 띠로 줄어든다.
   - "이미지 선택" 버튼(`<input type=file accept="image/*" multiple>`), 드래그앤드롭, 붙여넣기(Ctrl+V, 페이지 어디서나) 안내.
   - 지원 형식 안내: JPEG, PNG, WebP, AVIF, GIF(첫 프레임), BMP. HEIC는 브라우저가 읽을 수 있을 때만.
3. 설정 패널(모든 이미지에 공통 적용)
   - 출력 형식: 세그먼트 버튼 [JPEG] [WebP] [AVIF] [PNG]. 기본 WebP.
   - 압축 방식: 라디오 [품질 지정] [목표 용량]. PNG에서는 둘 다 숨기고 "무손실 최적화" 안내.
   - 품질: 슬라이더 0–100 + 숫자 입력. 형식별 기본값 JPEG 75, WebP 75, AVIF 50. 형식을 바꾸면 그 형식의 마지막 값으로 바뀐다.
   - 목표 용량: 숫자 입력(KB, 1–100000), 기본 200.
   - 리사이즈: 선택 [원본 크기] [최대 크기] [비율(%)].
     - 최대 크기: 가로 최대, 세로 최대(px, 빈칸 허용 = 제한 없음). 비율 유지, 박스 안에 맞춤, 확대하지 않음.
     - 비율: 1–100%.
   - 고급(접힘): 압축 노력(effort) 슬라이더. JPEG는 없음(대신 "점진적(progressive)" 체크, 기본 켜짐). WebP method 0–6(기본 4), AVIF 노력 0–10(기본 4, 내부 speed = 10 − 노력), PNG 최적화 수준 0–6(기본 2). 투명 배경을 JPEG로 바꿀 때 채울 색(기본 흰색).
   - 안내 문구(고정): "다시 인코딩하면 촬영 정보(EXIF·GPS 등 메타데이터)가 지워집니다. 사진 방향은 미리 적용됩니다."
4. 이미지 목록: 행마다 썸네일, 파일명, 원본 크기·해상도 → 결과 크기·해상도, 감소율 배지(예: "−68%", 커지면 "+12% 원본보다 큼" 경고색), 상태(대기/변환 중/완료/오류 메시지), [받기] [삭제] 버튼. 행을 누르면 비교 뷰에 표시.
   - 목록 위: 합계(원본 합계 → 결과 합계, 전체 감소율), [모두 받기(zip)] [모두 지우기].
5. 비교 뷰: 선택한 이미지의 원본(왼쪽)과 결과(오른쪽)를 겹쳐 놓고 세로 분할선을 드래그. 분할선은 `input[type=range]`로 키보드 조작 가능. 양쪽 상단에 라벨("원본 1.8MB", "WebP 412KB"). 화면에 맞춤 표시만 한다.
6. 바닥글: 오픈소스 고지 링크(NOTICE), 저장소 링크.

## 5. 상태 모델

`js/state.js`가 단일 store를 갖고, 변경 시 구독자에게 알린다(간단한 pub/sub, 프레임워크 없음).

```js
state = {
  settings: {
    format: 'webp',               // 'jpeg' | 'webp' | 'avif' | 'png'
    mode: 'quality',              // 'quality' | 'target'
    quality: { jpeg: 75, webp: 75, avif: 50 },
    targetKB: 200,
    resize: { mode: 'none', maxWidth: null, maxHeight: null, percent: 100 }, // mode: 'none'|'max'|'percent'
    effort: { webp: 4, avif: 4, png: 2 },
    jpegProgressive: true,
    background: '#ffffff',
  },
  items: [ {
    id, file, name, srcType, srcSize,
    srcWidth, srcHeight, srcUrl,          // srcUrl: object URL (해제 관리)
    status: 'queued' | 'working' | 'done' | 'error',
    stage: null | 'decode' | 'resize' | 'encode' | 'search',
    result: null | { blob, url, size, width, height, mime, ext, quality, encoder: 'wasm' | 'canvas', note },
    error: null | { code, message },
    settingsKey,                          // 결과를 만든 설정의 직렬화 키
  } ],
  selectedId: null,
  theme: 'auto',                          // 'auto' | 'light' | 'dark'
}
```

- `settings`와 `theme`만 `localStorage`(`lite-image:v1`)에 저장한다. 이미지와 결과는 저장하지 않는다.
- 설정이 바뀌면 400ms 디바운스 후, `settingsKey`가 다른 모든 항목을 `queued`로 돌리고 진행 중 작업을 취소한 뒤 다시 처리한다.
- 항목 삭제·전체 지우기 시 `srcUrl`, `result.url`을 `URL.revokeObjectURL`로 해제한다.

## 6. 모듈 구조(파일 목록)

```
lite-image/
├─ index.html              # 마크업, <script type="module" src="./js/main.js">
├─ css/app.css             # 자체 디자인, CSS 변수로 라이트/다크
├─ js/
│  ├─ main.js              # 진입점: store 생성, UI 바인딩, 입력 처리
│  ├─ state.js             # store, 설정 저장/복원, settingsKey
│  ├─ ui-settings.js       # 설정 패널 렌더·이벤트
│  ├─ ui-list.js           # 목록·합계·버튼
│  ├─ ui-compare.js        # 전후 비교 슬라이더
│  ├─ input.js             # 파일 선택·드롭·붙여넣기 → File[]
│  ├─ queue.js             # 작업 큐, Worker 생성/종료/재시작, 취소, 대체 경로 호출
│  ├─ worker.js            # 모듈 Worker: 디코드→리사이즈→인코드(→이분 탐색)
│  ├─ codecs.js            # 형식 메타(mime, ext, 기본값), 코덱 lazy 로더(Worker 안에서 사용)
│  ├─ resize-calc.js       # 출력 크기 계산(순수 함수, 메인·Worker 공용)
│  ├─ target-size.js       # 품질 이분 탐색(순수 로직, Worker에서 사용)
│  ├─ fallback.js          # Canvas 인코딩(OffscreenCanvas.convertToBlob / canvas.toBlob)
│  ├─ zip.js               # 무압축 zip 작성기(CRC32 포함)
│  └─ format.js            # 바이트·퍼센트 표시, 파일명 처리
├─ vendor/                 # scripts/vendor.mjs가 채운다(커밋함)
│  ├─ jsquash/jpeg/ webp/ avif/ oxipng/ resize/
│  ├─ wasm-feature-detect/index.js
│  └─ LICENSES/            # 각 패키지 LICENSE, LICENSE.codec.md 사본
├─ scripts/vendor.mjs      # 개발용: npm 패키지에서 vendor/로 복사·import 경로 치환
├─ package.json            # devDependencies에 jSquash 버전 고정(사이트 실행에는 불필요)
├─ .gitignore              # node_modules/
├─ .nojekyll
├─ NOTICE                  # squoosh 참고, jSquash·코덱 라이선스 고지
└─ README.md
```

의존 방향: `main → state, ui-*, input, queue` / `queue → worker.js(Worker), fallback, resize-calc` / `worker → codecs, resize-calc, target-size, fallback` / `codecs → vendor/*`. UI 모듈은 vendor를 직접 import하지 않는다(첫 화면에 wasm을 받지 않기 위해).

## 7. 처리 파이프라인

Worker 1개(`new Worker(new URL('./worker.js', import.meta.url), { type: 'module' })`)가 작업을 하나씩 처리한다. 목록 순서대로 처리하고, 선택한 항목이 대기 중이면 먼저 처리한다.

1. 디코드(Worker): `createImageBitmap(file, { imageOrientation: 'from-image', premultiplyAlpha: 'none', colorSpaceConversion: 'default' })` → `OffscreenCanvas`에 그려 `ImageData`를 얻는다. EXIF 방향은 여기서 픽셀에 반영된다.
   - 실패하고 파일이 AVIF면 `@jsquash/avif`의 decode로 다시 시도, WebP면 `@jsquash/webp` decode, JPEG면 `@jsquash/jpeg` decode.
   - Worker에 `OffscreenCanvas`가 없으면 메인 스레드에서 디코드해 `ImageData`를 넘긴다(`queue.js`가 처리).
   - 픽셀 수가 50MP를 넘으면 경고를 띄우고 계속한다(메모리 부족 시 오류로 처리).
2. 리사이즈: `resize-calc.js`로 목표 크기 계산.
   - `none`: 그대로. `max`: `scale = min(1, maxW/w, maxH/h)`(빈 값은 무한대). `percent`: `scale = p/100`. 결과는 반올림, 최소 1px.
   - scale < 1이면 `@jsquash/resize`(`method: 'lanczos3', fitMethod: 'stretch', premultiply: true, linearRGB: true`). 로드 실패 시 OffscreenCanvas `drawImage` + `imageSmoothingQuality = 'high'`.
3. 알파 처리: 출력이 JPEG이고 알파가 255가 아닌 픽셀이 있으면 배경색과 합성한다.
4. 인코드:
   - JPEG: `@jsquash/jpeg` encode `{ ...defaults, quality, progressive }`.
   - WebP: `@jsquash/webp` encode `{ ...defaults, quality, method: effort }`.
   - AVIF: `@jsquash/avif` encode `{ ...defaults, quality, speed: 10 - effort }`.
   - PNG: `@jsquash/oxipng` optimise(`ImageData`, `{ level, interlace: false, optimiseAlpha: false }`)(내부 `optimise_raw`가 ImageData를 바로 PNG로 만든다. `@jsquash/png`는 쓰지 않는다).
   - 코덱 모듈 import는 처음 쓸 때 한 번 하고 Promise를 캐시한다.
5. 목표 용량 모드(`target-size.js`, JPEG·WebP·AVIF만):
   - 범위 lo=1, hi=95(AVIF는 hi=90). 먼저 hi로 인코딩해 목표 이하면 끝.
   - 아니면 이분 탐색, 최대 7회. 목표 이하인 결과 중 가장 높은 품질을 고른다.
   - lo=1에서도 목표를 넘으면 가장 작은 결과를 쓰고 `note: 'TARGET_UNREACHABLE'`("목표 용량까지 줄이지 못했습니다. 리사이즈를 함께 쓰세요")를 붙인다.
   - 시도마다 `progress` 메시지로 현재 품질을 보낸다.
6. 결과: `ArrayBuffer`를 transfer로 메인에 보낸다. 메인은 Blob과 object URL을 만든다.

Worker 수명: 작업이 끝나고 10초 동안 새 작업이 없으면 종료한다. 취소(설정 변경, 항목 삭제)는 Worker `terminate()` 후 다음 작업 때 새로 만든다(wasm 연산은 중간에 멈출 수 없으므로).

### 대체 경로(코덱 로드 실패)

- 코덱 import·wasm 인스턴스화가 실패하면 Worker는 `CODEC_LOAD_FAILED`를 보내고, `queue.js`는 그 형식에 대해 이번 세션 동안 Canvas 경로를 쓴다.
- Canvas 경로: JPEG `image/jpeg`, WebP `image/webp`, PNG `image/png`를 `OffscreenCanvas.convertToBlob({ type, quality: q/100 })`(없으면 메인 `canvas.toBlob`)로 만든다. 결과 Blob의 `type`이 요청과 다르면(예: Safari의 WebP 미지원) 실패로 본다.
- AVIF는 Canvas 대체가 없다. "AVIF 인코더를 불러오지 못했습니다. WebP를 쓰세요" 오류.
- 목표 용량 모드도 Canvas 경로에서 같은 이분 탐색을 쓴다.
- 결과 행에 "브라우저 기본 인코더 사용(압축률이 낮을 수 있음)" 표시(`encoder: 'canvas'`).

## 8. Worker 메시지 프로토콜

모든 메시지는 `{ type, jobId, ... }`. `jobId`는 메인이 만드는 증가 정수다. 메인은 현재 `jobId`와 다른 응답을 버린다.

메인 → Worker

| type | 필드 | 설명 |
|---|---|---|
| `job` | `jobId`, `itemId`, `source`(File/Blob 또는 `{ imageData }`), `settings`(정규화된 설정 사본) | 작업 1건 처리 |
| `warmup` | `format` | 형식을 고르면 코덱을 미리 불러온다(선택 사항) |

Worker → 메인

| type | 필드 | 설명 |
|---|---|---|
| `progress` | `jobId`, `stage`('decode'\|'resize'\|'encode'\|'search'), `attempt?`, `quality?` | 진행 표시 |
| `decoded` | `jobId`, `width`, `height` | 원본 해상도(목록 표시용) |
| `done` | `jobId`, `buffer`(transfer), `mime`, `ext`, `width`, `height`, `quality`, `encoder`, `note?` | 완료 |
| `error` | `jobId`, `code`, `message` | 실패 |

오류 코드: `DECODE_FAILED`, `CODEC_LOAD_FAILED`, `ENCODE_FAILED`, `NO_OFFSCREEN`(메인 디코드 필요), `OUT_OF_MEMORY`, `UNKNOWN`. 메인은 Worker의 `error` 이벤트(스크립트 로드 실패 등)도 받아 현재 작업을 `CODEC_LOAD_FAILED`로 처리하고 Worker를 다시 만든다.

## 9. vendor 파일 준비

사이트는 빌드하지 않는다. 개발자가 버전을 올릴 때만 아래를 실행하고 결과를 커밋한다.

```
npm install          # package.json devDependencies (정확한 버전 고정)
node scripts/vendor.mjs
```

`package.json` devDependencies(2026-12-11 확인한 최신):

| 패키지 | 버전 | 라이선스 |
|---|---|---|
| @jsquash/jpeg | 1.6.0 | Apache-2.0 (코덱 MozJPEG는 LICENSE.codec.md) |
| @jsquash/webp | 1.5.0 | Apache-2.0 |
| @jsquash/avif | 2.1.1 | Apache-2.0 |
| @jsquash/oxipng | 2.3.0 | Apache-2.0 |
| @jsquash/resize | 2.1.1 | Apache-2.0 |
| wasm-feature-detect | 1.10.1 | Apache-2.0 (jSquash 의존성) |

`scripts/vendor.mjs`가 하는 일:

1. `vendor/jsquash/`, `vendor/wasm-feature-detect/`, `vendor/LICENSES/`를 비우고 다시 만든다.
2. 패키지마다 아래 파일을 같은 상대 경로로 복사한다(`node_modules/@jsquash/<pkg>/` → `vendor/jsquash/<pkg>/`). `.d.ts`, `README.md`, `package.json`은 복사하지 않는다.

| 패키지 | 복사 | 제외 |
|---|---|---|
| jpeg | `index.js`, `encode.js`, `decode.js`, `meta.js`, `utils.js`, `codec/pre.js`, `codec/enc/mozjpeg_enc.{js,wasm}`, `codec/dec/mozjpeg_dec.{js,wasm}` | |
| webp | `index.js`, `encode.js`, `decode.js`, `meta.js`, `utils.js`, `codec/pre.js`, `codec/enc/webp_enc.{js,wasm}`, `codec/enc/webp_enc_simd.{js,wasm}`, `codec/dec/webp_dec.{js,wasm}` | |
| avif | `index.js`, `encode.js`, `decode.js`, `meta.js`, `utils.js`, `codec/pre.js`, `codec/enc/avif_enc.{js,wasm}`, `codec/dec/avif_dec.{js,wasm}` | `codec/enc/avif_enc_mt.*`(멀티스레드, COOP/COEP 필요) |
| oxipng | `index.js`, `optimise.js`, `meta.js`, `codec/pre.js`, `codec/pkg/squoosh_oxipng.js`, `codec/pkg/squoosh_oxipng_bg.wasm` | `codec/pkg-parallel/**` |
| resize | `index.js`, `meta.js`, `util.js`, `lib/resize/pkg/*.{js,wasm}`, `lib/hqx/pkg/*.{js,wasm}`, `lib/magic-kernel/pkg/*.{js,wasm}` | |

   - 위 목록은 2026-12-11 설치본에서 확인한 구조다. 스크립트는 목록의 파일이 없으면 실패로 끝나야 한다(버전 변경 감지).
   - 스크립트는 복사한 JS의 상대 import(`./`, `../`)가 모두 vendor 안에서 풀리는지 검사한다.
3. `node_modules/wasm-feature-detect/dist/esm/index.js` → `vendor/wasm-feature-detect/index.js`.
4. bare import 치환: `avif/encode.js`, `webp/encode.js`, `oxipng/optimise.js`의 `from 'wasm-feature-detect'`를 `from '../../wasm-feature-detect/index.js'`로 바꾼다. 다른 파일에 bare import가 남아 있으면 실패로 끝낸다. (모듈 Worker에서는 import map을 믿을 수 없으므로 치환한다.)
5. 각 패키지의 `LICENSE`, `codec/LICENSE.codec.md`, `lib/*/LICENSE.codec.md`, wasm-feature-detect `LICENSE`를 `vendor/LICENSES/<pkg>-<원래이름>`으로 복사한다.
6. 복사한 파일 목록과 크기를 출력한다(대략 합계 6–7MB, 그중 AVIF 인코더 wasm 약 3.5MB).

wasm 위치: emscripten 산출물은 `import.meta.url` 기준으로 `.wasm`을 찾고, wasm-bindgen 산출물(oxipng, resize)은 `new URL('*_bg.wasm', import.meta.url)`을 쓴다. 같은 폴더 구조로 복사하면 `/lite-image/` 하위 경로에서도 별도 설정 없이 동작한다. GitHub Pages는 `.wasm`을 `application/wasm`으로 내보내므로 `instantiateStreaming`이 된다.

멀티스레드: GitHub Pages에서는 COOP/COEP를 설정할 수 없어 `crossOriginIsolated`가 false이고, `wasm-feature-detect`의 `threads()`가 false를 돌려 단일 스레드 파일만 import된다. 만약 true가 나와 제외한 파일을 import하다 실패하면 `CODEC_LOAD_FAILED` 경로로 처리된다.

## 10. 다운로드

- 개별: `<a href={result.url} download={이름}>`. 이름은 원본 파일명에서 확장자를 바꾼 것(`photo.HEIC` → `photo.webp`). 확장자는 jpeg→`jpg`, webp, avif, png.
- 전체: 무압축(store, method 0) zip 하나로 결정한다. 이유: 순차 다운로드는 브라우저의 "여러 파일 다운로드" 허용 창이 뜨고 누락이 생기기 쉽다. 결과 이미지는 이미 압축돼 있어 deflate 이득이 거의 없으므로 store로 충분하고, CRC32 + local header + central directory만 쓰면 의존성 없이 150줄 안팎으로 끝난다.
  - 완료된 항목만 담는다. 처리 중인 항목이 있으면 버튼에 "완료된 N개 받기"로 표시.
  - 파일명 중복 시 `name (2).webp` 식으로 붙인다. 파일명은 UTF-8 플래그(general purpose bit 11)를 켠다.
  - zip 이름: `lite-image-YYYYMMDD-HHmm.zip`. ZIP64는 지원하지 않는다(합계 4GB 초과 시 오류 안내).

## 11. 오류 처리

| 상황 | 처리 | 사용자 문구(예) |
|---|---|---|
| 이미지가 아닌 파일 | 목록에 넣지 않고 토스트 | "이미지 파일이 아니어서 건너뛰었습니다: a.pdf" |
| 디코드 실패(HEIC 등) | 항목 `error` | "이 브라우저에서 읽을 수 없는 형식입니다" |
| 코덱 로드 실패 | Canvas 대체, 행에 표시 / AVIF는 오류 | "브라우저 기본 인코더로 변환했습니다" / "AVIF 인코더를 불러오지 못했습니다. WebP를 쓰세요" |
| Canvas가 요청 형식을 못 만듦 | 항목 `error` | "이 브라우저는 WebP 저장을 지원하지 않습니다" |
| 인코딩 실패·메모리 부족 | Worker 재시작, 항목 `error`, 다음 작업 계속 | "이미지가 너무 커서 변환하지 못했습니다. 리사이즈를 써 보세요" |
| 결과가 원본보다 큼 | 완료로 두고 경고색 배지 | "원본보다 12% 큽니다" |
| 목표 용량 도달 실패 | 가장 작은 결과 + 안내 | "목표 용량까지 줄이지 못했습니다(최소 품질 결과 312KB)" |
| 설정 값이 범위를 벗어남 | 입력 시 범위로 고정 | — |

한 항목의 실패가 다른 항목 처리를 막지 않는다. 오류 항목에는 [다시 시도] 버튼을 둔다.

## 12. 디자인 메모(자체)

- squoosh의 색·아이콘·모양(물방울 다운로드 버튼, 보라/분홍 테마)을 쓰지 않는다.
- CSS 변수 `--bg`, `--fg`, `--muted`, `--accent`, `--ok`, `--warn`, `--danger`. `:root[data-theme=dark]`와 `@media (prefers-color-scheme: dark)` 둘 다 지원.
- 시스템 글꼴(`system-ui, "Apple SD Gothic Neo", "Malgun Gothic", sans-serif`), 외부 웹폰트 없음.
- 버튼·입력은 키보드 포커스 표시, 진행 상태는 `aria-live="polite"`로 알린다.
- 모바일(360px)에서 1단 배치, 비교 뷰는 목록 아래.

## 13. 수용 기준(QA 체크리스트)

배포 주소 `https://sanghyun-io.github.io/lite-image/`와 로컬 정적 서버(`npx serve .` 등, 하위 경로 흉내를 위해 상위 폴더에서 `/lite-image/`로 열기) 양쪽에서 확인한다. 브라우저: Chrome 최신, Edge 최신, Firefox 최신, Safari 17+(가능하면).

입력
- [ ] 파일 선택으로 여러 장(예: 5장)을 한 번에 넣으면 모두 목록에 나온다.
- [ ] 드래그앤드롭, Ctrl+V 붙여넣기(스크린샷)로 넣을 수 있다.
- [ ] PDF 등 이미지가 아닌 파일은 건너뛰고 안내한다.
- [ ] EXIF 방향(Orientation=6)인 세로 사진이 결과에서 바로 서 있다.

변환
- [ ] JPEG·WebP·AVIF·PNG 각각 결과가 나오고, 받은 파일이 그 형식으로 열린다(파일 시그니처 확인).
- [ ] 품질 슬라이더를 낮추면 결과 크기가 줄어든다.
- [ ] 리사이즈 최대 1920×1920에서 4000×3000 사진이 1920×1440이 된다. 작은 이미지는 확대되지 않는다.
- [ ] 비율 50%에서 가로·세로가 절반이 된다.
- [ ] 목표 용량 200KB에서 결과가 200KB 이하이거나, 불가능하면 안내가 뜬다.
- [ ] 투명 PNG를 JPEG로 바꾸면 배경이 흰색(설정 색)이다. WebP·AVIF·PNG는 투명이 유지된다.
- [ ] PNG(OxiPNG) 결과가 원본 픽셀과 같다(무손실).
- [ ] 설정을 바꾸면 모든 항목이 다시 처리되고, 이전 결과가 늦게 도착해 덮어쓰지 않는다.

코덱 로딩·대체
- [ ] 첫 화면 로드 시 `.wasm` 요청이 없다. 형식을 처음 쓸 때 그 형식의 wasm만 받는다.
- [ ] 모든 요청 경로가 `/lite-image/` 아래다(루트 경로 404 없음).
- [ ] `vendor/jsquash/webp/codec/enc/*.wasm` 요청을 DevTools로 막으면 WebP가 Canvas 경로로 나오고 표시가 붙는다.
- [ ] 같은 방법으로 AVIF를 막으면 AVIF 항목만 오류가 나고 다른 항목은 계속된다.
- [ ] 큰 이미지(약 8000×6000) 처리 중에도 페이지 스크롤·슬라이더가 멈추지 않는다(Worker 처리).

결과·다운로드
- [ ] 행마다 원본/결과 크기, 해상도, 감소율이 맞게 나온다(합계 포함).
- [ ] 결과가 원본보다 크면 경고 배지가 나온다.
- [ ] 비교 슬라이더를 마우스·터치·키보드(←/→)로 움직일 수 있다.
- [ ] 개별 받기 파일명이 `원래이름.새확장자`다.
- [ ] 모두 받기 zip을 Windows 탐색기와 macOS에서 열 수 있고, 한글 파일명이 깨지지 않으며, 중복 이름에 번호가 붙는다.

기타
- [ ] 메타데이터 제거 안내가 보이고, 결과 JPEG에 EXIF(GPS 포함)가 없다.
- [ ] 다크모드 자동/수동 전환이 되고, 새로고침 후 설정이 유지된다.
- [ ] 변환 중 네트워크 탭에 이미지 업로드 요청이 없다(외부 도메인 요청 0건).
- [ ] 항목 삭제·전체 지우기 후 object URL이 해제된다(메모리 증가 없음).
- [ ] NOTICE에 squoosh(참고), jSquash, 각 코덱 라이선스가 적혀 있다.

## 14. 범위 밖

1단계에서 범위 밖이던 항목 중 2단계에 들어온 것:

- 자르기, 회전(90°·수평 맞추기), 뒤집기, 색 조정, 필터 프리셋 → 15절.
- "이미지별 다른 설정" 중 편집만 이미지별로 둔다. 압축 설정(형식·품질·리사이즈·목표 용량)은 여전히 전체 공통이다.

2단계까지 범위 밖이던 항목 중 3단계(16절)에 들어온 것:

- 팔레트 축소(PNG 색 수 줄이기) → 16.2.
- 편집 내용을 다른 이미지에 복사·일괄 적용 → 16.4.
- (새 항목) 결과를 클립보드로 복사 → 16.3, 압축 설정 프리셋 → 16.5.

계속 범위 밖(3단계 이후):

- 비교 뷰의 확대/이동(편집기 안의 "100% 보기"는 15.7절에 있지만, 비교 뷰는 1단계처럼 화면 맞춤만 한다).
- 이미지별 압축 설정(프리셋도 전체 공통 설정에만 적용), 편집 상태 저장(새로고침하면 사라짐), 편집 복사 내용의 저장(메모리에만 둠).
- 곡선·HSL·노출·하이라이트/그림자·비네트·노이즈 제거·부분 보정·텍스트/스티커·원근 보정.
- JPEG XL·GIF 애니메이션, 멀티스레드(coi-serviceworker 등), 오프라인(PWA), 메타데이터 보존 옵션.
- PNG 외 형식의 팔레트 축소, 팔레트 직접 지정·편집, libimagequant(GPLv3) 계열 코덱.
- 클립보드: 여러 이미지 한 번에 복사, 원본(편집 전) 복사, 클립보드 읽기로 설정·편집 가져오기.
- 프리셋 내보내기/가져오기(파일), 기본 프리셋 수정·숨기기, 프리셋에 편집값 포함.

## 15. 2단계: 사진 편집

작성일: 2026-12-11 · 상태: 구현 전 설계안

### 15.1 목표와 원칙

- 목록의 이미지마다 자르기, 90° 회전, 뒤집기, 수평 맞추기, 조정(밝기·대비·채도·색온도·선명도), 필터 프리셋을 적용할 수 있다.
- 편집은 비파괴다. 원본 `File`은 그대로 두고, 이미지마다 편집값(`item.edits`)만 메모리에 둔다. 압축 설정은 1단계처럼 전체 공통이다.
- 처리 순서: 디코드(EXIF 방향 반영) → 편집(기하 → 색 → 필터 → 선명도) → 리사이즈 → 알파 합성(JPEG) → 인코드. 편집은 Worker에서 원본 해상도로 적용한다.
- 미리보기와 최종 결과는 같은 순수 함수 모듈(`js/edit-ops.js`)을 쓴다. 미리보기는 입력이 축소본일 뿐이다. CSS `filter`, `ctx.filter`로 흉내 내지 않는다.
- 외부 라이브러리를 추가하지 않는다. 모든 연산은 자체 JS 코드로 한다(wasm 추가 없음).
- 편집값은 `localStorage`에 저장하지 않는다(새로고침하면 사라진다). 이미지도 저장하지 않는다.
- 편집이 없는 항목(`item.edits === null`)은 1단계와 완전히 같은 경로·같은 `settingsKey`·같은 결과 바이트로 처리한다.

### 15.2 화면 구성

진입

- 목록 행의 [편집] 버튼(`data-act="edit"`), 비교 뷰 위의 [이 이미지 편집] 버튼. 행에 포커스가 있을 때 `E` 키도 같은 동작.
- 디코드에 실패한 항목(`DECODE_FAILED`)은 [편집]을 비활성화하고 `title`에 사유를 둔다. 처리 대기·처리 중 항목은 편집할 수 있다(편집 시작은 큐와 무관).
- 편집된 항목은 행 이름 옆에 `편집됨` 배지, 행 동작에 [편집 초기화] 버튼이 나온다. 썸네일은 편집본 미리보기(15.9절 `editedUrl`)가 있으면 그것을 쓴다.
- [편집 초기화]는 바로 적용하고 토스트 "편집을 초기화했습니다 [되돌리기]"(5초)를 띄운다. 토스트에 버튼 1개를 둘 수 있게 `toast(msg, action)`으로 확장한다.

편집기(모달)

- `<dialog id="editor">`를 `showModal()`로 연다. 포커스 가두기와 `Esc`(=취소)는 브라우저 기본 동작을 쓴다. 열려 있는 동안 페이지의 붙여넣기·드롭 입력은 무시한다.
- 넓은 화면(> 860px): 가운데 크게(최대 1200×90vh). 왼쪽 미리보기 무대, 오른쪽 도구 패널(폭 320px).
- 좁은 화면(≤ 860px, 360px 포함): 전체 화면(`100dvw × 100dvh`). 위에서부터 상단 막대, 미리보기 무대(남는 높이 전부), 도구 탭, 도구 시트(최대 높이 44dvh, 세로 스크롤, 조정 탭은 라벨과 슬라이더를 한 줄에 배치). 가로 스크롤이 생기지 않는다. 버튼·슬라이더·숫자 입력·핸들의 터치 영역은 44×44px 이상. 무대에 22px 안쪽 여백을 두어 이미지 가장자리의 핸들이 잘리지 않는다. 비율 칩·가로/세로 전환은 직전 사각형의 중심을 기준으로 최대 영역을 다시 잡는다(비율을 바꿀 때마다 줄어들지 않는다). 비율 고정 시 모서리 핸들은 키보드로도 줄어든다.

```
┌ 상단 막대 ───────────────────────────────────────────────┐
│ [취소]  편집 · photo.jpg     [↶ 실행 취소][↷ 다시 실행]  [적용] │
├ 무대 ───────────────────────────┬ 도구 패널 ──────────────┤
│                                 │ [자르기·회전][조정][필터] │
│      미리보기 canvas             │  (탭 내용)               │
│      + 자르기 오버레이           │                         │
│  1920 × 1080 px · 원본 4000×3000 │                         │
│ [원본 보기(누르는 동안)] [100% 보기] │ [전체 초기화]            │
└─────────────────────────────────┴─────────────────────────┘
```

탭 내용

- 자르기·회전: 비율 칩(라디오 그룹) [자유] [원본] [1:1] [4:3] [3:2] [16:9], [가로/세로 전환](1:1·자유에서는 비활성), 회전 [↺ 90°] [↻ 90°], 뒤집기 [좌우] [상하], 수평 맞추기 슬라이더(−45°~45°, 0.1° 단위, 숫자 입력 함께), [자르기 초기화].
- 조정: 밝기, 대비, 채도, 색온도(−100~100), 선명도(0~100). 모두 기본 0. 슬라이더 옆에 현재 값(`<output>`). 슬라이더·라벨 더블클릭, 또는 슬라이더 포커스에서 `Delete`/`Backspace`로 0으로 초기화.
- 필터: 프리셋 카드 7개([없음] + 15.6절의 6개). 카드마다 축소본(긴 변 96px)에 같은 연산을 적용한 썸네일. 카드는 라디오 그룹(방향키 이동). 아래에 강도 슬라이더 0~100(기본 100, 더블클릭 시 100으로).

무대

- 자르기·회전 탭이 열려 있으면 "자르기 모드": 회전·뒤집기·수평이 반영된 전체 프레임을 보여 주고, 자르기 사각형 바깥은 반투명 어둡게(`rgba(0,0,0,.55)`), 사각형에 3분할 안내선, 모서리 핸들 4개 + 변 핸들 4개. 사각형 안을 끌면 이동, 핸들을 끌면 크기 조절. 회전된 프레임 바깥(이미지가 없는 곳)은 체크무늬.
- 다른 탭이면 "결과 모드": 자르기까지 반영한 최종 편집본만 화면에 맞춰 보여 준다.
- 무대 아래에 자르기 결과 크기(원본 해상도 기준 px)와 원본 해상도를 표시한다. 크기 조절 중에는 실시간으로 바뀐다.
- [원본 보기]: 누르고 있는 동안(포인터·`Space` 키 누름) 편집 전 이미지를 보여 준다. `aria-pressed`로 상태를 알린다.
- [100% 보기]: 결과 모드에서 무대 중앙 영역을 원본 해상도 1:1 픽셀로 보여 준다(15.7절). 선명도 확인용. 끌어서 위치 이동.

키보드

| 키 | 동작 |
|---|---|
| `Ctrl/⌘+Z` | 실행 취소 |
| `Ctrl/⌘+Shift+Z`, `Ctrl+Y` | 다시 실행 |
| `Ctrl/⌘+Enter` | 적용 |
| `Esc` | 취소(변경이 있으면 "변경 내용을 버릴까요?" 확인) |
| `R` / `Shift+R` | 오른쪽 / 왼쪽 90° 회전 (텍스트 입력에 포커스가 없을 때) |
| 자르기 사각형 포커스 + 방향키 | 이동(원본 기준 10px, `Shift`와 함께 1px) |
| 핸들 포커스 + 방향키 | 그 핸들 방향으로 크기 조절(같은 단위) |
| 슬라이더 `Delete`/`Backspace` | 기본값으로 초기화 |

- 자르기 사각형과 핸들 8개는 `tabindex=0`, `role="slider"`가 아닌 버튼형 요소로 두고 `aria-label`("자르기 영역, 1920×1080, 위치 500,0" / "왼쪽 위 모서리")을 갱신한다. 변경 결과는 무대 아래 크기 표시(`aria-live="polite"`)로 알린다.
- 적용·취소 후 포커스는 편집기를 연 버튼으로 돌아간다.

### 15.3 편집 상태 모델

```js
item.edits = null | {          // null = 편집 없음(1단계와 동일 처리)
  rot: 0,                      // 0 | 90 | 180 | 270, 시계 방향
  flipH: false,                // 회전 뒤 화면 기준 좌우 뒤집기
  flipV: false,                // 회전 뒤 화면 기준 상하 뒤집기
  straighten: 0,               // −45.0 ~ 45.0 (도, 0.1 단위), 양수 = 시계 방향
  crop: null | { x, y, w, h }, // 15.4절 "기준 프레임" 대비 0~1 비율. null = 자동(전체 또는 수평 맞춤 최대 사각형)
  aspect: 'free',              // 'free' | 'original' | '1:1' | '4:3' | '3:2' | '16:9'
  portrait: false,             // true 이면 비율을 뒤집는다(4:3 → 3:4)
  adjust: { brightness: 0, contrast: 0, saturation: 0, temperature: 0, sharpen: 0 }, // 정수
  filter: { id: 'none', strength: 100 },
}
```

- 새 항목은 `edits: null`, `editedUrl: null`(편집본 미리보기 URL, 15.9절), `editsKey: ''`을 갖는다.
- `js/edit-geom.js`의 `canonicalEdits(e)`가 값 범위를 고정하고(정수 반올림, `straighten`은 0.1 단위, `crop` 값은 소수 4자리), 모든 값이 기본이면 `null`을 돌려준다. 기본 판정: `rot=0, flip 둘 다 false, straighten=0, crop=null`(또는 전체 프레임과 같음), `adjust` 모두 0, `filter.id='none'`(또는 강도 0). `aspect`·`portrait`는 결과에 영향이 없으면(crop null) 기본 판정에서 무시한다.
- `editsKey(e) = e ? JSON.stringify(canonicalEdits(e)) : ''` (키 순서 고정).
- 적용 시 `item.edits = canonicalEdits(draft)`. 그래서 편집기에서 바꿨다가 원래 값으로 되돌리고 적용하면 `null`이 되어 재처리가 일어나지 않는다.

실행 취소 스택(편집기 세션 안에서만)

- `js/edit-history.js`: `createHistory(initial, limit = 50)` → `{ current, push(next), undo(), redo(), canUndo, canRedo }`. 스냅샷은 `structuredClone`한 편집값 전체(작은 객체라 차분 저장 불필요).
- 한 번의 "확정 동작"마다 한 번 `push`한다. 슬라이더는 `input` 이벤트로 미리보기만 갱신하고 `change` 이벤트(놓을 때, 키보드 조작 후)에 `push`. 자르기 끌기는 `pointerup`에, 키보드 이동은 마지막 키 입력 400ms 후에 묶어서 `push`. 버튼(회전·뒤집기·비율·프리셋·초기화)은 누를 때마다 `push`.
- 현재와 같은 값(`editsKey` 동일)은 `push`하지 않는다. `push`하면 redo 꼬리를 버린다. 50개를 넘으면 가장 오래된 것을 버린다.
- [적용]: 현재 값을 `item.edits`에 넣고 닫는다. [취소]·`Esc`: 버리고 닫는다. 세션 스택은 닫을 때 버린다(목록의 [편집 초기화]는 15.2절 토스트 되돌리기로만 복구).

### 15.4 좌표계

용어

- 원본 프레임 `W × H`: 디코드 결과(EXIF 방향이 이미 반영된 픽셀). 1단계 `decode()`와 같다.
- 기준 프레임 `W' × H'`: 원본에 `rot`, `flipH`, `flipV`를 적용한 것. `rot`이 90·270이면 `W'=H, H'=W`.
- 수평 맞춤 캔버스: 기준 프레임과 크기·중심 `c = (W'/2, H'/2)`이 같은 가상 평면. 이미지는 이 평면에서 `c`를 중심으로 `straighten`만큼 시계 방향으로 돌아가 있다.
- 자르기 사각형: 수평 맞춤 캔버스 위의 축 정렬 사각형. 저장은 `W'`, `H'` 대비 비율, 실제 처리는 정수 px `{x0, y0, w, h}`. 결과 이미지 크기는 `w × h`.

연속 좌표(픽셀 중심 = 정수 + 0.5)로 출력 픽셀 `(i, j)`의 샘플 위치를 구한다.

1. 자르기: `p = (x0 + i + 0.5, y0 + j + 0.5)`.
2. 수평 맞춤 역회전(화면 좌표, y가 아래): `θ = straighten · π/180`,
   `q = c + [[cos θ, sin θ], [−sin θ, cos θ]] · (p − c)`.
3. 뒤집기 역변환(기준 프레임): `flipH`면 `q.x = W' − q.x`, `flipV`면 `q.y = H' − q.y`.
4. 90° 회전 역변환(`q = (u, v)` → 원본 `(X, Y)`):
   - 0: `(u, v)` · 90: `(v, H − u)` · 180: `(W − u, H − v)` · 270: `(W − v, u)`.
5. 원본에서 `(X − 0.5, Y − 0.5)` 위치를 쌍선형 보간으로 읽는다(가장자리는 clamp). 알파가 있으면 알파 가중(premultiplied)으로 보간한 뒤 다시 나눈다(투명 가장자리의 검은 테 방지).

- `θ = 0`이면 2·5단계가 정수 좌표가 되므로 보간 없이 픽셀을 그대로 복사하는 빠른 경로를 쓴다. 따라서 90° 회전·뒤집기·자르기만 한 결과는 무손실이다(QA 15.12에서 픽셀 일치로 확인).
- 정수 인덱스로 쓰면 90° 시계 회전은 원본 `(x, y)` → 결과 `(H − 1 − y, x)`, 좌우 뒤집기는 `(x, y)` → `(W' − 1 − x, y)`이다.

회전·뒤집기 조합 규칙(정규형)

- 변환은 항상 `뒤집기 ∘ 회전` 순서(회전 먼저, 그다음 화면 기준 뒤집기)로 저장한다.
- 사용자가 회전 버튼을 누르면 화면에 보이는 그림이 그대로 90° 돌아가야 한다. 회전 R90과 좌우 뒤집기 Fh는 `R90 ∘ Fh = Fv ∘ R90`이므로, ±90° 회전 시 `flipH`와 `flipV`를 서로 바꾸고 `rot = (rot ± 90) mod 360`. 뒤집기 버튼은 해당 플래그만 토글.
- 회전하면 자르기 사각형도 같이 돈다(비율 좌표에서 시계 90°: `x' = 1 − (y + h), y' = x, w' = h, h' = w`. 반시계: `x' = y, y' = 1 − (x + w)`). `portrait`도 토글해 비율 칩이 4:3 ↔ 3:4로 따라간다. 좌우 뒤집기는 `x' = 1 − x − w`, 상하 뒤집기는 `y' = 1 − y − h`. `straighten`은 뒤집기 시 부호를 바꾼다(화면에서 기울기가 거울상이 되므로), 90° 회전 시 유지.

자르기 유효 조건(빈 모서리 금지)

- 사각형의 네 꼭짓점을 위 2단계로 옮긴 점 `q`가 모두 `[0, W'] × [0, H']` 안에 있어야 한다(허용 오차 1e-6). `θ = 0`이면 사각형이 기준 프레임 안에 있는 것과 같다.
- `crop = null`일 때의 자동 사각형: 비율 `a`(자유·원본이면 `W'/H'`, 프리셋이면 그 비율)의 중심 정렬 최대 사각형.
  `h = floor(min(W' / (a·|cos θ| + |sin θ|), H' / (a·|sin θ| + |cos θ|)))`, `w = round(a·h)`, 맞지 않으면 `h`를 1씩 줄인다. 중심은 `c`.
  → 수평 맞추기 슬라이더를 움직이면 결과가 자동으로 확대된 것처럼 보이고 빈 모서리가 생기지 않는다.
- 사용자 사각형이 있는데 `straighten`이 바뀌어 유효하지 않게 되면: 사각형 중심을 고정하고 비율을 유지한 채 배율 `s ∈ (0, 1]`을 이분 탐색(24회)으로 줄인다. 중심 자체가 유효 영역 밖이면 중심을 `c` 쪽으로 옮기며 같은 탐색을 한다.
- 끌기 중 후보 사각형이 유효하지 않으면, 직전 유효 사각형과 후보 사이를 `t ∈ [0, 1]`로 이분 탐색(16회)해 가장 멀리 간 유효 사각형을 쓴다(핸들이 경계에 "걸리는" 느낌).
- 고정 비율 칩을 누르면 현재 사각형 중심을 기준으로 그 비율의 유효 최대 사각형으로 바꾼다. 비율 고정 중 모서리 끌기는 비율을 유지하고, 변 핸들은 반대 변 중심을 기준으로 비율을 유지하며 커진다.
- 최소 크기: 화면에서 핸들 간격 24 CSS px, 원본 기준 1px 이상.

비율 → 정수 px 변환(`cropToPixels(edits, W, H)`, 미리보기 표시와 Worker가 같은 함수를 쓴다)

- `x0 = round(x·W')`, `y0 = round(y·H')`, `w = max(1, round(w·W'))`, `h = max(1, round(h·H'))`, 프레임 안으로 clamp.
- 고정 비율 `aw:ah`(portrait면 뒤집기)이면 비율 좌표의 반올림 오차를 없애려고 다시 맞춘다: 더 제한되는 쪽 변을 기준으로 두고 다른 변을 `Math.round(기준 × 비율)`로 정한다. 유효하지 않으면 기준 변을 1px씩 줄여 다시 맞춘다(최대 8회). 1:1이면 결과는 반드시 `w = h`.

### 15.5 픽셀 연산

모든 색 연산은 sRGB 감마 값을 0~1 실수로 다룬다(선형화하지 않음: 단순하고, 미리보기와 결과가 같고, 사용자가 기대하는 "사진 앱" 느낌과 가깝다). 알파는 바꾸지 않는다. 마지막에 `Math.round`로 0~255에 넣는다(`Uint8ClampedArray`).

순서(고정)

1. 기하: 회전·뒤집기·수평 맞춤·자르기를 15.4절 방식으로 한 번의 리샘플로 처리 → 새 버퍼 `w × h`.
2. 채널별 톤(LUT): 색온도 → 밝기 → 대비. 세 연산이 모두 채널별 1차원 함수라서 R·G·B 각 256칸 LUT 3개로 합쳐 한 번에 적용한다.
3. 채도(픽셀별, 채널 간 연산).
4. 필터 프리셋의 색 행렬·바랜 효과(15.6절, 픽셀별).
5. 선명도(언샤프 마스크, 공간 연산, 마지막).

2~4단계는 한 루프에서 처리한다. 값이 모두 0이고 필터가 없으면 그 단계를 건너뛴다(편집이 기하뿐이면 색 연산 없음 → 무손실 유지).

수식(`v`는 0~1, 슬라이더 값 `t, b, k, s`는 −100~100, 선명도 `a`는 0~100)

| 조정 | 수식 | 비고 |
|---|---|---|
| 색온도 `t` | `R' = R·(1 + 0.15·t/100)`, `B' = B·(1 − 0.15·t/100)`, `G' = G` | +는 따뜻하게(노랑), −는 차갑게(파랑) |
| 밝기 `b` | `v' = v^γ`, `γ = 2^(−b/100)` | 0·1(검정·흰색) 고정, 단조 증가. +100이면 γ=0.5 |
| 대비 `k` | `v' = (v − 0.5)·f + 0.5`, `f = k ≥ 0 ? 1 + k/50 : 1 + k/100` | +100이면 f=3, −100이면 f=0(회색 한 색) |
| 채도 `s` | `L = 0.2126R + 0.7152G + 0.0722B`, `v' = L + (v − L)·(1 + s/100)` | −100이면 흑백, +100이면 차이 2배 |
| 선명도 `a` | `Y`(위 `L`과 같은 가중치)를 가우시안 흐림한 `Yb`, `d = Y − Yb`, `|d| < 2/255`면 `d = 0`, 각 채널에 `+ (a/100)·1.5·d` | 밝기 채널만 날카롭게 해 색 번짐을 막는다 |

- 각 단계 뒤에 0~1로 clamp한다.
- 선명도 커널: 분리형 5탭 이항 커널 `[1, 4, 6, 4, 1] / 16`(σ ≈ 1px)을 가로·세로로 적용. 가장자리는 clamp. 큰 이미지 메모리를 아끼려고 512행 띠 단위(위아래 2행 여유)로 `Float32Array`를 써서 처리한다.
- 커널 반경은 처리하는 버퍼의 픽셀 기준이다. 따라서 화면 맞춤 미리보기(축소본)의 선명도는 원본보다 강해 보이는 근사이고, 정확한 모습은 [100% 보기](원본 해상도 영역에 같은 함수를 적용)로 확인한다. 이 한계는 도움말 문구로 알린다: "선명도는 100% 보기에서 정확히 보입니다".

### 15.6 필터 프리셋

결정: 필터는 사용자 슬라이더 값을 바꾸지 않는 별도 층이다. 프리셋 1개 = `조정값 더하기` + (선택) `색 행렬` + (선택) `바랜 효과`. 강도 `m = strength/100`으로 전체를 비례 적용한다.

- 유효 조정값 = `clamp(사용자 값 + 프리셋 조정값 × m)`. 이 합친 값으로 15.5절 2·3·5단계를 계산한다(그래서 슬라이더를 0으로 돌려도 필터 효과는 남고, 필터를 [없음]으로 바꿔도 슬라이더 값은 남는다).
- 색 행렬 `M`(3×3)은 4단계에서 `v' = lerp(v, M·v, m)`.
- 바랜 효과 `fade`(0~1)는 행렬 뒤에 `v' = v·(1 − 0.25·fade·m) + 0.1·fade·m`(검정을 띄우고 흰색을 낮춤).

| id | 이름 | 조정값 더하기 | 행렬 | fade |
|---|---|---|---|---|
| `mono` | 흑백 | 대비 +10 | 모든 행 `[0.2126, 0.7152, 0.0722]` | 0 |
| `sepia` | 세피아 | — | `[[.393,.769,.189],[.349,.686,.168],[.272,.534,.131]]` | 0 |
| `warm` | 따뜻하게 | 색온도 +35, 채도 +10 | — | 0 |
| `cool` | 차갑게 | 색온도 −35, 채도 −5 | — | 0 |
| `vivid` | 선명하게 | 대비 +20, 채도 +30, 선명도 +30 | — | 0 |
| `vintage` | 빈티지 | 색온도 +15, 채도 −30, 대비 −10 | 세피아 행렬을 30%만 섞은 행렬 `0.7·I + 0.3·Sepia` | 1 |

- 프리셋 정의는 `js/edit-ops.js`의 `FILTERS` 배열 하나에 둔다(UI 라벨 포함). 이름·수치는 자체로 정한 것이다.

### 15.7 미리보기 성능 전략

- 미리보기 전용 모듈 Worker `js/preview-worker.js`를 편집기를 열 때 만들고 닫을 때 `terminate()`한다(1단계 변환 Worker는 취소 때 terminate되므로 공유하지 않는다).
- 열 때: 미리보기 Worker가 `item.file`을 공유 디코드 함수(`js/decode.js`, 1단계 `worker.js`의 `decode()`·`sniffKind()`를 옮긴 것, wasm 대체 디코드 포함)로 읽고, 원본 해상도 `W × H`를 알린 뒤 긴 변 `P = min(1600, 무대 긴 변 CSS px × devicePixelRatio)`로 줄인 "미리보기 원본"을 만들어 보관한다(축소는 OffscreenCanvas `drawImage` + `imageSmoothingQuality='high'`. 이 축소는 화면용이라 결과와 같을 필요가 없다). 원본 전체 ImageData는 버린다. 단, [100% 보기]용으로 원본 `ImageBitmap`은 닫지 않고 보관한다(필요한 영역만 `drawImage`로 잘라 읽기 위해).
- 렌더 요청: 메인은 편집값이 바뀔 때마다 `requestAnimationFrame`으로 모아 프레임당 최대 1번 `{ type:'render', seq, edits, mode, quality }`를 보낸다. Worker는 한 번에 하나만 처리하고, 처리 중 도착한 요청은 가장 최신 것만 남긴다(latest-wins). 메인은 자기가 보낸 최신 `seq`보다 오래된 응답을 버린다.
- 2단계 품질: 슬라이더를 끄는 중(`input` 이벤트 연속)에는 `quality:'draft'`로 미리보기 원본을 긴 변 800px로 한 번 더 줄인 것에 연산하고, 입력이 150ms 멈추거나 `change`가 오면 `quality:'full'`(긴 변 P)로 다시 그린다. 목표: 1600×1200 기준 full 1회 50ms 이하, draft 15ms 이하(중간급 노트북).
- 자르기 모드(`mode:'frame'`): 기하 단계를 "자르기 없이 수평 맞춤 캔버스 전체"로 실행(이미지 밖은 알파 0)하고 색 연산까지 적용한 프레임 이미지를 받는다. 사각형·핸들 끌기는 이 이미지 위에 오버레이(DOM/SVG)만 움직이므로 끄는 동안 픽셀 연산이 없다. 회전·뒤집기·수평 값이 바뀔 때만 다시 렌더한다.
- 결과 모드(`mode:'result'`): 미리보기 원본에 편집 전체를 적용(자르기는 비율 좌표를 미리보기 해상도로 환산). 결과는 `ImageBitmap`으로 transfer해 메인의 `<canvas>`에 `drawImage`.
- [100% 보기](`mode:'actual'`): 원본 해상도 출력에서 화면에 보이는 영역(무대 크기 × dpr, 최대 1024×1024) + 선명도 커널 여유 2px만 계산한다. 출력 좌표 영역 → 15.4절 역변환으로 원본에서 필요한 경계 상자를 구해 `ImageBitmap`에서 그 부분만 읽는다. 같은 `applyEdits`에 "출력 영역 오프셋"을 넘기는 방식이라 최종 결과의 해당 영역과 픽셀이 같다.
- 필터 카드 썸네일: 미리보기 원본을 긴 변 96px로 줄인 것에 프리셋별로 `applyEdits`를 돌려 한 번 만든다(현재 사용자 조정값 반영, 슬라이더 `change` 때 갱신).
- 대체: `Worker`나 `OffscreenCanvas`가 없으면 메인 스레드에서 같은 함수를 돌린다(draft만 실시간, full은 300ms 디바운스).
- 메모리: 편집기를 닫으면 미리보기 Worker를 terminate해 축소본·비트맵을 모두 해제한다.

### 15.8 Worker 프로토콜 변경

변환 Worker(`worker.js`)

- `job.settings`에 `edits` 필드를 더한다: `settings = { ...normalizedSettings(), edits: item.edits }`(`null` 가능). 그 밖의 필드는 1단계와 같다.
- `runJob` 순서: `decode` → `decoded`(원본 W×H, 1단계와 같음) → `edits`가 있으면 `progress { stage:'edit' }` 후 `img = applyEdits(img, edits)`(원본 버퍼는 즉시 참조 해제) → 편집 결과 크기로 `calcSize` → 리사이즈 → 알파 합성 → 인코드.
- 편집이 있으면 `done`에 `edited: { buffer, width, height }`를 더한다: 편집 직후(리사이즈·압축 전) 이미지를 긴 변 1024px 이하로 줄여 `OffscreenCanvas.convertToBlob({ type:'image/png' })`로 만든 미리보기(transfer). 비교 뷰 왼쪽과 목록 썸네일에 쓴다.
- 새 진행 단계 `edit`("편집 적용 중"). 새 오류 코드 없음: 편집 중 메모리 부족은 기존 `OUT_OF_MEMORY`로 보내되 문구를 "편집을 적용하기에 이미지가 너무 큽니다. 자르기로 영역을 줄여 보세요"로 바꾼다(`stage==='edit'`일 때).
- 목표 용량 탐색은 편집이 끝난 이미지로 1단계와 같이 한다(편집은 1번만 한다).

키(재처리 판단)

- 전역 `settingsKey()`는 1단계 그대로 둔다. 항목별 키 `itemKey(item) = settingsKey() + '|' + item.editsKey`를 새로 만든다(`item.editsKey`는 `item.edits`가 바뀔 때 `editsKey()`로 미리 계산해 둔다).
- `queue.js`: `nextItem`, `reprocessAll`, `pump`의 `key`를 `itemKey(item)`로 바꾼다. `current.key`도 항목별 키. `ui-list.js`의 "새 설정으로 다시 처리 대기 중" 판정도 `itemKey`로.
- 편집 적용·초기화(`setEdits(id, edits)`, `queue.js` 새 함수): `item.edits`, `item.editsKey`를 바꾸고, 그 항목이 처리 중이면 `cancelCurrent()`, 키가 달라졌으면 `status='queued'`로 두고 `pump()`. 이전 결과는 새 결과가 올 때까지 남기되 행에 "편집 내용으로 다시 처리 대기 중"을 표시(1단계의 설정 변경과 같은 방식). 편집 항목은 선택 항목 우선 규칙에 따라 바로 처리되도록 적용 시 그 항목을 선택한다.
- 늦게 도착한 이전 결과는 1단계처럼 `jobId` 비교로 버린다.

미리보기 Worker(`preview-worker.js`, 새 파일)

| 방향 | type | 필드 |
|---|---|---|
| 메인 → | `open` | `file`, `maxPreview`(P) |
| 메인 → | `render` | `seq`, `edits`, `mode`('frame'\|'result'\|'actual'), `quality`('draft'\|'full'), `viewport?`(actual일 때 출력 좌표 사각형) |
| 메인 → | `thumbs` | `seq`, `edits`(필터 제외 값) |
| ← Worker | `opened` | `width`, `height`(원본 W×H, EXIF 반영) |
| ← Worker | `rendered` | `seq`, `bitmap`(transfer), `width`, `height`, `cropPx?`(원본 기준 정수 자르기) |
| ← Worker | `thumbs` | `seq`, `items: [{ id, bitmap }]` |
| ← Worker | `error` | `code`('DECODE_FAILED'\|'NO_OFFSCREEN'\|'OUT_OF_MEMORY'), `message` |

### 15.9 상태·UI 변경 요약

- `item`에 `edits`, `editsKey`, `editedUrl`(편집본 미리보기 object URL, 없으면 null) 추가. `editedUrl`은 새 결과가 오거나 편집 초기화·항목 삭제·전체 지우기 시 `revokeObjectURL`.
- 비교 뷰: 편집된 항목은 왼쪽을 원본 대신 `editedUrl`로, 라벨을 "편집본(압축 전)"으로 바꾼다(자르기로 비율이 달라져 원본과 겹칠 수 없고, 압축 품질 비교가 목적이므로). `--ratio`는 결과 해상도 기준. 편집 없는 항목은 1단계와 같다.
- 목록 행: `편집됨` 배지, [편집], [편집 초기화], 진행 단계 `edit` 문구. 해상도 표시는 "원본 W×H → 결과 w×h" 그대로(결과가 편집·리사이즈 후 크기).
- 압축 설정 변경 시 편집값은 유지되고, 모든 항목이 1단계처럼 다시 처리된다.

### 15.13 자르기 중앙 스냅·스마트 가이드

`js/edit-snap.js`(순수 함수, DOM 없음, `tests/edit-snap.test.mjs`). `ui-editor → edit-snap`.

- 대상 중심: 기준 프레임(수평 맞춤 캔버스) 중심 `(Wp/2, Hp/2)`. 회전·수평 반영된 자르기 가능 프레임의 중앙이다.
- 거리 판정은 화면(CSS) px: `k`(프레임 px/CSS px, `pxPerCss`)로 나눠 비교하므로 줌·dpr과 무관하다. 붙는 거리 8px, 한 번 붙으면 14px 안에서는 유지(히스테리시스). 스냅 입력은 항상 포인터가 만든 스냅 전 좌표(`start + 포인터 변위`)라서 떨어질 때는 그 위치로 돌아가고(상대 오프셋 유지), 보정 거리가 튀지 않게 떨어지는 순간 80ms 보간(`.ed-crop.ease`)을 준다.
- 이동: 영역 중심을 x, y 따로 붙인다(둘 다 붙으면 십자). 크기 조절: 움직이는 변이 중앙선에 붙는다(`snapResize`가 포인터 변위를 고쳐 `resizeRect`에 넣는다).
- 비율 고정 크기 조절 결정: 비율 유지가 우선이므로 한 축만 스냅한다. 변 핸들은 그 변의 축, 모서리 핸들은 비율 때문에 크기를 정하는 주축만 스냅하고 다른 축 변위는 스냅된 크기에 맞춰 같이 고친다(`resizeRect`의 `max(w, h*a)`에서 스냅된 값이 스냅 안 된 축에 밀려 한쪽에서만 붙는 문제 방지). 고친 값을 기존 `resizeRect`에 그대로 넣으므로 비율은 깨지지 않는다.
- 가이드: 프레임 전체를 가로지르는 1px(dpr 반영) 마젠타 `#ff3bd4` 선 + 어두운 외곽 그림자, 80ms 페이드인. 표시 여부는 `clampDrag` 이후 최종 사각형이 실제로 중앙(±0.5px)일 때만 켜므로 빈 모서리 방지 제약에 밀리면 가이드가 꺼진다. 끌기가 끝나면 사라진다.
- 값 반영: 스냅은 오버레이만이 아니라 `crop` 값 자체에 반영된다(결과 픽셀 좌우·상하 여백 차이 ±1px, 홀수 차이 때문).
- Alt(Option)를 누른 채 끌면 스냅 끔(가이드 없음). 방향키 이동은 스냅 없음. pointerup마다 undo 1단계는 그대로.
- 접근성: `aria-live` 크기 줄에 스냅 상태일 때만 ` · 가운데 맞춤`이 붙는다(붙고 떨어질 때만 바뀜). 모바일은 붙는 순간 `navigator.vibrate?.(8)`(떨어질 때는 없음).

### 15.10 파일 목록(새로 생기거나 바뀌는 것)

| 파일 | 구분 | 내용 |
|---|---|---|
| `js/edit-geom.js` | 새 | 순수 함수: 기준 프레임 크기, 회전·뒤집기 정규형 갱신, 자르기 비율↔px(`cropToPixels`), 자동 최대 사각형, 유효 검사·이분 탐색 보정, 비율 프리셋, `canonicalEdits`, `editsKey`, `isIdentity`. DOM 없음 |
| `js/edit-ops.js` | 새 | 순수 함수: `applyEdits(src, edits, { outRect?, allowOutside? })`(입출력은 `{ data, width, height }`), 기하 리샘플, 톤 LUT, 채도, 필터(`FILTERS`), 언샤프 마스크. DOM·ImageData 생성자 의존 없음(Node 테스트 가능) |
| `js/edit-history.js` | 새 | 실행 취소 스택 |
| `js/decode.js` | 새 | `worker.js`의 `decode`, `sniffKind`를 옮김(두 Worker 공용) |
| `js/preview-worker.js` | 새 | 편집기 미리보기 Worker |
| `js/ui-editor.js` | 새 | 편집기 dialog: 탭, 슬라이더, 자르기 오버레이(포인터·키보드), 무대 렌더, 히스토리, 적용·취소 |
| `js/worker.js` | 변경 | `decode.js` 사용, `edit` 단계, `done.edited` |
| `js/queue.js` | 변경 | `itemKey`, `setEdits`, `edited` 수신·`editedUrl` 관리 |
| `js/state.js` | 변경 | `itemKey()`, 항목 기본 필드 |
| `js/main.js` | 변경 | 편집기 초기화, 삭제·지우기 시 편집기 닫기·URL 해제, 편집기 열린 동안 입력 무시, `toast(msg, action)` |
| `js/ui-list.js` | 변경 | [편집]·[편집 초기화]·배지·`E` 키, 썸네일 `editedUrl`, `itemKey` |
| `js/ui-compare.js` | 변경 | 편집본 기준 비교, [이 이미지 편집] 버튼 |
| `index.html` | 변경 | `<dialog id="editor">` 마크업(초기 숨김, 스크립트 없이도 문서 구조 유지) |
| `css/app.css` | 변경 | 편집기 레이아웃(넓은/좁은 화면), 오버레이·핸들, 체크무늬, 다크모드 변수 재사용 |
| `tests/edit-ops.test.mjs`, `tests/edit-geom.test.mjs`, `tests/edit-history.test.mjs` | 새 | `node --test tests/`로 도는 단위 테스트(15.12절 수치 검증). 의존성 없음 |
| `qa/fixtures.html`, `qa/inspect.html` | 새 | 개발용 정적 페이지(링크 없음, 외부 요청 없음). fixtures: 검증용 이미지 생성·다운로드. inspect: 받은 결과 파일을 넣으면 해상도, 지정 좌표 RGBA, 평균 휘도, 채널 최대 차이, 두 파일 픽셀 차이를 출력 |
| `README.md`, `SPEC.md` | 변경 | 편집 기능 안내 |

의존 방향 추가: `ui-editor → edit-geom, edit-history, preview-worker(Worker)`, `preview-worker → decode, edit-ops, edit-geom`, `worker → decode, edit-ops, edit-geom`, `edit-ops → edit-geom`. UI 모듈은 여전히 vendor를 import하지 않는다(편집기를 열어도 wasm은 브라우저가 못 읽는 형식의 디코드 대체 때만 받는다).

### 15.11 오류·경계 조건

| 상황 | 처리 |
|---|---|
| 편집기 열 때 디코드 실패 | 편집기 안에 "이 이미지는 편집할 수 없습니다(이 브라우저에서 읽을 수 없는 형식)" + [닫기]. 항목에는 영향 없음 |
| `OffscreenCanvas` 없음 | 메인 스레드 대체(15.7). 그것도 실패하면 위와 같은 안내 |
| 편집기 열린 채 그 항목 삭제·전체 지우기 | 모달이라 UI로는 불가. 코드상 발생하면 편집기를 닫고 토스트 "편집하던 이미지가 목록에서 사라져 편집을 닫았습니다" |
| 편집기 열린 동안 붙여넣기·드롭 | 무시(모달 밖 입력) |
| 처리 중인 항목에 편집 적용 | 현재 작업 취소 후 새 키로 재처리. 늦게 온 이전 결과는 `jobId`로 버림 |
| 큰 이미지(> 50MP) | 편집 단계에서 원본·출력 버퍼가 동시에 필요하다(약 2배). 메모리 부족이면 `OUT_OF_MEMORY` + 편집용 문구. 기하 없이 색 조정만이면 제자리(in-place) 처리해 버퍼 1개로 끝낸다 |
| 자르기 결과가 1px 미만이 되는 입력 | `cropToPixels`가 최소 1×1로 고정 |
| `straighten`이 ±45° 밖·NaN | `canonicalEdits`가 범위로 고정, NaN은 0 |
| 투명 PNG | 알파 보존, 수평 맞춤 보간은 알파 가중. JPEG 출력이면 편집 뒤 1단계 배경색 합성 |
| GIF | 첫 프레임만 편집(1단계와 같음) |
| EXIF 방향 | 미리보기·결과 모두 `imageOrientation:'from-image'` 디코드 결과를 원본 프레임으로 쓰므로 일치. 편집기는 "바로 선" 사진에서 시작 |
| 편집 후 리사이즈 | `calcSize`는 편집 결과 크기에 적용. 확대하지 않음 규칙 유지 |
| 편집으로 원본과 같은 값 | `canonicalEdits` → `null` → 1단계 결과와 같은 키(재처리 없음) |
| 실행 취소 50개 초과 | 가장 오래된 것부터 버림 |

### 15.12 2단계 QA 체크리스트(수용 기준)

1단계 13절 항목은 모두 다시 통과해야 한다(회귀). 아래는 추가 항목이다. 수치 검증 도구: `node --test tests/`(순수 함수), `qa/fixtures.html`(검증 이미지 생성), `qa/inspect.html`(결과 파일 수치 확인). 수치 검증의 출력 형식은 PNG, 리사이즈 [원본 크기]로 한다(손실 압축 영향 제거). 조정 수치 예시는 15.5절 수식에서 계산한 기대값이다.

검증 이미지(`qa/fixtures.html`이 만든다)

- `quad-400x300.png`: 4분면 — 왼쪽 위 빨강(255,0,0), 오른쪽 위 초록(0,255,0), 왼쪽 아래 파랑(0,0,255), 오른쪽 아래 흰색.
- `gray128-256.png`: 256×256 단색 (128,128,128). `gray100-256.png`: (100,100,100).
- `edge-256.png`: 왼쪽 절반 (64,64,64), 오른쪽 절반 (192,192,192).
- `photo-4000x3000.jpg`: 4000×3000 그라데이션+잡음. `alpha-300x200.png`: 가운데 원만 불투명, 나머지 알파 0.
- 1단계 QA의 EXIF Orientation=6 사진.

기하

- [ ] 편집 없음: 행에 `편집됨` 배지가 없고, `itemKey`가 `settingsKey() + '|'`이며, PNG 결과가 1단계 결과와 바이트까지 같다.
- [ ] 90° 오른쪽 회전: `quad-400x300.png` → 결과 300×400. 결과 (299,0)이 빨강, (0,0)이 파랑, (299,399)가 초록, (0,399)가 흰색(원본 (x,y) → (H−1−y, x)).
- [ ] 90°를 네 번(오른쪽): 원본과 픽셀 차이 0, `edits`가 `null`로 정규화되어 배지 없음.
- [ ] 좌우 뒤집기: 결과 (399,0)이 빨강, (0,0)이 초록. 원본 모든 (x,y)와 결과 (399−x, y)의 픽셀 차이 0.
- [ ] 정규형: "좌우 뒤집기 → 오른쪽 90°" 결과와 "오른쪽 90° → 상하 뒤집기" 결과가 픽셀 차이 0이고 `editsKey`가 같다.
- [ ] 1:1 자르기: `photo-4000x3000.jpg`에서 [1:1]만 누르고 적용 → 결과 3000×3000(정사각형), 원본 (500,0)~(3499,2999) 영역(PNG로 받아 원본 PNG 변환본과 비교 시 차이 0).
- [ ] 16:9 → 4000×2250. [가로/세로 전환] 9:16 → 1688×3000. 4:3 + 90° 회전 → 3000×4000 프레임에서 3:4 비율 유지.
- [ ] 자유 비율에서 핸들을 끌면 무대 아래 px 표시가 실시간으로 바뀌고, 적용 결과 해상도가 표시값과 같다.
- [ ] 수평 맞추기 10°, 자르기 없음: `photo-4000x3000.jpg` → 3288×2466(±1). 단위 테스트에서 결과 네 꼭짓점의 역변환 좌표가 `[0,4000]×[0,3000]` 안. 미리보기 결과 모드 모서리에 체크무늬(빈 영역)가 보이지 않는다. `alpha` 없는 입력의 결과에 알파 < 255 픽셀이 0개.
- [ ] 수평 맞추기 −45°/45° 끝값, 0.1° 단위 숫자 입력이 동작하고, 기존 자르기가 있을 때 각도를 바꾸면 사각형이 줄어들 뿐 빈 모서리가 생기지 않는다.
- [ ] 자르기 핸들을 이미지 밖으로 끌어도 경계에서 멈춘다(마우스·터치).

조정·필터

- [ ] 밝기 +50: `gray128` → 모든 픽셀 157(±1), 평균 휘도 증가. 밝기 −50 → 96(±1). 0과 255 픽셀은 그대로(단위 테스트).
- [ ] 밝기 +값에서 `photo` 결과 평균 휘도(Rec.709 Y)가 원본보다 크다(`qa/inspect.html`).
- [ ] 대비 +25: `gray100` → 86(±1), `gray128` → 128(±1).
- [ ] 채도 −100: 결과 모든 픽셀에서 max(R,G,B) − min(R,G,B) = 0.
- [ ] 색온도 +100: `gray128` → (147,128,109)(±1). −100 → (109,128,147)(±1).
- [ ] 선명도 0: 결과와 원본 차이 0. 선명도 100: `edge-256`에서 경계 바로 왼쪽 열 값 < 64, 오른쪽 열 값 > 192(오버슈트). `gray128`(평탄)은 차이 0.
- [ ] 필터 [흑백]: 채널 최대 차이 0. [세피아]: `gray128`에서 R > G > B. 강도 0: 필터 없음과 픽셀 차이 0, `edits`가 `null`.
- [ ] 필터를 고른 뒤 슬라이더 값이 바뀌지 않고, 필터 [없음]으로 돌려도 슬라이더 값이 남는다.
- [ ] 슬라이더 더블클릭·`Delete`로 0(필터 강도는 100)이 된다.

미리보기 = 결과

- [ ] `quad-400x300.png`, `gray128`처럼 긴 변이 미리보기 한도(P) 이하인 이미지에서 결과 모드 미리보기 픽셀(`canvas.getImageData`)과 PNG 결과 픽셀 차이가 0(조정·필터·선명도·회전·자르기 조합 3가지 이상).
- [ ] `photo-4000x3000.jpg` 선명도 50 + 밝기 20에서 [100% 보기] 영역 픽셀이 PNG 결과의 같은 영역과 차이 0.
- [ ] 소스에 `ctx.filter`, CSS `filter:` 사용이 없다(`grep -rn "filter" js css`로 확인, 필터 프리셋 코드 이름 제외).

편집 상태·흐름

- [ ] 서로 다른 3개 동작 후 실행 취소 3번 → 처음 상태(`editsKey` 같음), 다시 실행 3번 → 마지막 상태. 버튼·`Ctrl+Z`·`Ctrl+Shift+Z`·`Ctrl+Y` 모두.
- [ ] 슬라이더를 한 번 끌어 놓으면 실행 취소 1단계만 생긴다.
- [ ] [취소]·`Esc`: 항목이 바뀌지 않고 재처리가 일어나지 않는다. 변경이 있을 때 확인 창이 뜬다.
- [ ] [적용]: 행에 `편집됨` 배지, 상태 "편집 적용 중" → 완료, 썸네일·비교 뷰 왼쪽이 편집본.
- [ ] [편집 초기화]: 배지가 사라지고 결과가 편집 전 결과와 같은 크기·해상도. 토스트 [되돌리기]로 편집이 돌아온다.
- [ ] 이미지 A만 편집하면 A만 다시 처리되고 B·C는 다시 처리되지 않는다.
- [ ] 편집된 상태에서 형식·품질·리사이즈를 바꾸면 편집이 유지된 채 모두 다시 처리된다. 리사이즈 최대 1920×1920 + 1:1 자르기(4000×3000) → 1920×1920.
- [ ] 목표 용량 모드에서도 편집이 반영되고 결과가 목표 이하(또는 안내).
- [ ] 처리 중(인코딩 중) 항목에 편집을 적용하면 이전 결과가 나중에 덮어쓰지 않는다.
- [ ] 새로고침하면 편집이 사라진다(이미지도 없음). `localStorage`에 `edits`가 없다.
- [ ] EXIF Orientation=6 사진: 편집기에서 바로 서 있고, 오른쪽 90° 회전 결과가 화면에서 본 대로 나온다.
- [ ] 투명 PNG 자르기·회전 후 WebP/PNG는 투명 유지, JPEG는 배경색 합성. 수평 맞춤 가장자리에 검은 테가 없다.
- [ ] 50MP 근처 이미지 편집 적용 중에도 페이지가 멈추지 않는다(Worker). 메모리 부족이면 편집용 안내 문구.

접근성·화면

- [ ] 마우스 없이 키보드만으로: 행 [편집] → 탭 전환 → 비율 선택 → 자르기 사각형 이동·크기 조절 → 슬라이더 조정 → 적용, 포커스가 [편집] 버튼으로 돌아온다. 편집기 안에서 `Tab`이 밖으로 새지 않는다.
- [ ] 360×640 화면: 편집기가 전체 화면, 가로 스크롤 없음, 도구 시트 스크롤, 터치로 핸들·사각형 이동, 페이지가 같이 스크롤되지 않는다(`touch-action: none`). 버튼 44px 이상.
- [ ] 다크모드 자동·수동 모두에서 편집기 대비가 읽기 쉽고 오버레이·핸들이 보인다.
- [ ] 미리보기 반응: 1600px 미리보기에서 슬라이더를 끌 때 끊김 없이 따라오고(Performance 패널에서 긴 작업 50ms 이상이 메인 스레드에 없다), 놓은 뒤 0.3초 안에 full 품질로 바뀐다.

네트워크·자원

- [ ] 편집기를 열고 닫아도 외부 도메인 요청 0건, 새 `.wasm` 요청 없음(브라우저가 직접 못 읽는 형식 제외).
- [ ] 편집기를 닫으면 미리보기 Worker가 종료된다(DevTools Sources/Threads에서 사라짐). 항목 삭제·전체 지우기 후 `editedUrl`이 해제된다.
- [ ] `node --test tests/` 통과.

## 16. 3단계: 색 수 줄이기·클립보드 복사·편집 일괄 적용·프리셋

작성일: 2026-12-11 · 상태: 구현 전 설계안

### 16.1 목표와 원칙

- 네 기능을 더한다: (1) PNG 색 수 줄이기(팔레트 축소), (2) 결과를 클립보드로 복사, (3) 편집을 다른 이미지에 적용, (4) 용도별 압축 프리셋.
- 1·2단계 원칙을 그대로 지킨다: 사진은 서버로 보내지 않는다, 외부 요청 0건(새 코드도 모두 저장소 안), 빌드 없음, 한국어 UI, 다크모드, 360px 모바일, 키보드만으로 모든 기능 사용 가능.
- 새 외부 라이브러리를 넣지 않는다. 색 수 줄이기는 자체 구현(16.2.1 근거), 나머지는 브라우저 표준 API만 쓴다. 그래서 `package.json`·`scripts/vendor.mjs`·`vendor/LICENSES`·NOTICE는 바뀌지 않는다.
- 회귀 금지: PNG [무손실 최적화](기본)와 JPEG·WebP·AVIF의 `settingsKey()` 문자열은 1·2단계와 바이트까지 같아야 한다(16.6). 기존 테스트 4개 파일은 수정 없이 통과해야 한다.

### 16.2 PNG 색 수 줄이기(팔레트 축소)

#### 16.2.1 라이브러리 결정: 자체 구현

후보 비교(2026-12-11, 스크래치 폴더에 설치해 Node 22에서 측정. 시험 이미지는 4000×3000 그라데이션+잡음, 고유 색 약 330만, 256색. PSNR은 원본 대비 RGB):

| 후보 | 라이선스 | 크기(배포할 파일) | 4000×3000 시간 | PSNR(디더 없음) | 디더링 | 판단 |
|---|---|---|---|---|---|---|
| libimagequant(pngquant, squoosh `imagequant`) | GPLv3(상용 별도) | wasm 약 200KB | — | — | 있음 | **제외**: 저장소에 넣을 수 없음 |
| image-q 4.0.0 | MIT | esm 103KB | 팔레트 13.6초 + 적용 9.0초(디더 없음) | 28.88 | FS 등 여러 종 | 제외: 너무 느림(1000×750에서도 FS 적용 1.2초) |
| UPNG.js 2.1.0 `quantize` | MIT | 31KB(전체 PNG 코덱, pako 의존) | 2.1초 | 29.45 | 없음 | 제외: 디더링 없음, 필요 없는 PNG 인코더·pako 동봉 |
| gifenc 1.0.3 `quantize` | MIT | 9KB | 0.14초 | 27.45 | 없음 | 제외: 품질 낮음(rgba4444 히스토그램), 디더링 없음 |
| **자체 구현**(median-cut + k-means 다듬기 + Floyd–Steinberg) | 저장소 라이선스 | 약 8KB(예상 200줄) | 팔레트 0.11–0.14초 + 재매핑 0.29초(디더 없음) / 0.69초(FS) | 29.54 | FS, 강도 조절 | **채택** |

- 측정은 시제품 코드(스크래치)로 했다. 브라우저 Worker(V8/SpiderMonkey/JSC)에서는 1~2배 느릴 수 있어 목표를 "4000×3000에서 양자화 1.5초 이하(중간급 노트북)"로 둔다. 전체 시간은 뒤따르는 OxiPNG가 지배한다(같은 이미지 level 0: 0.6초, level 2: 4.1초).
- OxiPNG 확인: 256색 이하 RGBA를 `optimise_raw`에 넣으면 OxiPNG가 스스로 인덱스 PNG로 줄인다. 4000×3000 256색 → `IHDR` bit depth 8, color type 3, 2,840KB(같은 이미지 무손실 원본 11,494KB). 알파가 있는 1000×750 시험에서 `PLTE` + `tRNS`가 생기고, 16색이면 bit depth 4, 2색이면 1이 된다. 그래서 인덱스 PNG를 직접 쓰는 코드는 만들지 않는다.
- 단, OxiPNG는 더 작은 쪽을 고르므로 모든 색이 회색이면 그레이스케일(color type 0), 아주 작은 이미지는 RGB(2)·RGBA(6)가 나올 수 있다. 보장하는 것은 "고유 색 수 ≤ N"이고, color type 3은 사진 크기 이미지에서의 기대값이다(QA 16.10에 반영).
- 결정 근거 요약: 허용 라이선스 라이브러리 중 실용 속도(1–2초)를 내는 것은 디더링이 없고, 디더링이 있는 것은 수십 초가 걸린다. 자체 구현은 둘 다 만족하고, 의존성·라이선스 고지가 늘지 않으며, Node 단위 테스트로 수치 검증이 된다.

#### 16.2.2 알고리즘(`js/quantize.js`, 순수 함수, DOM 없음)

`quantize(img, { colors, dither })` → 같은 크기 RGBA(`Uint8ClampedArray`, 제자리 수정 가능)와 `{ paletteSize, exact }`.

1. 빠른 경로: 고유 RGBA 색을 세다가(`Map`, `colors + 1`개가 되면 중단) `colors` 이하이면 양자화하지 않고 그대로 둔다(`exact: true`, 무손실). 이때 알파 0 픽셀의 RGB도 바꾸지 않는다.
2. 히스토그램: 알파 0 픽셀은 모두 칸 0 하나로 모은다(결과 색 `(0,0,0,0)`). 나머지는 R·G·B 상위 5비트 + A 상위 4비트(2^19칸)로 세고, 칸마다 실제 값 합을 함께 저장해 평균색을 쓴다(`Uint32Array` 1개 + `Float64Array` 4개, 약 18MB).
3. 분할(median-cut): 가중 분산이 가장 큰 상자를 분산이 가장 큰 축(R·G·B·A)의 가중 중앙값에서 둘로 나눈다. 상자 수가 `colors`(알파 0 칸이 있으면 `colors − 1`)가 될 때까지.
4. 다듬기: 칸 평균색을 대상으로 k-means 2회(거리 `0.299·dR² + 0.587·dG² + 0.114·dB² + dA²`). 결과를 반올림해 팔레트로 쓴다.
5. 재매핑: 가장 가까운 팔레트 색(거리 `3dR² + 6dG² + dB² + 10dA²`)을 6-6-6-4비트 키 캐시(`Int16Array` 2^22, 8MB)로 찾는다.
6. 디더링(`dither` 0~1, 0이면 끔): Floyd–Steinberg(7/16, 3/16, 5/16, 1/16), 줄마다 방향을 바꾸는 serpentine 순서, 오차 × `dither`. 오차는 두 줄짜리 `Float32Array`에만 둔다. 알파 0인 원본 픽셀은 오차를 받지도 주지도 않는다(투명 경계의 색 번짐 방지). 디더링한 값이 알파 0 칸으로 떨어지지 않게, 원본 알파가 0이 아니면 결과 알파도 0이 아니게 고정한다.
7. 결정적이다: 같은 입력·옵션이면 같은 출력(난수 없음).

목표 용량 탐색용으로 `createQuantizer(img)`를 따로 둔다: 1~2단계(빠른 경로 판정, 히스토그램)를 한 번만 하고 `run(colors, dither)`만 반복한다.

#### 16.2.3 화면

PNG를 고르면 지금은 압축 방식 블록을 숨기고 "무손실 최적화" 안내만 보인다. 이를 PNG 전용 방식 선택으로 바꾼다.

```
출력 형식  [JPEG] [WebP] [AVIF] [PNG✓]
PNG 방식   (•) 무손실 최적화  ( ) 색 수 줄이기  ( ) 목표 용량
색 수      [====|=======] [256] 색      ← 색 수 줄이기일 때
           [256] [128] [64] [32] [16]   ← 빠른 선택 칩
[✓] 디더링(그라데이션의 계단 줄이기)  강도 [====|==] 100
안내: 색 수를 줄이면 화질이 바뀝니다(손실). 아이콘·그림·화면 캡처에 잘 맞고, 사진은 계단이 보일 수 있습니다.
```

- 라디오 `name=pngmode` 값 `lossless | palette | target`. `lossless`·`palette`는 `settings.mode='quality'`, `target`은 `settings.mode='target'`으로 저장한다(목표 용량은 형식 공통 값 `targetKB` 그대로). 즉 WebP에서 [목표 용량]을 고른 채 PNG로 바꾸면 PNG도 [목표 용량]이다(1단계의 "형식 공통 방식"과 같은 규칙). 이때 안내 "PNG 목표 용량은 색 수를 줄여 맞춥니다(손실)"가 보인다.
- 색 수: 슬라이더 2–256(정수) + 숫자 입력 + 칩 5개. 기본 256.
- 디더링: 체크박스(기본 켜짐) + 강도 슬라이더 0–100(기본 100, 체크 해제 시 비활성). 목표 용량 모드에서도 보인다(색 수만 숨김).
- 고급 설정의 PNG "최적화 수준"은 세 방식 모두에 적용된다.
- 결과 행 상태 문구: `색 수 줄이기` → "256색으로 줄임(디더링)" / 빠른 경로 → "원래 37색이라 그대로 저장(무손실)" / 목표 용량 → "64색으로 맞춤". 비교 뷰 오른쪽 라벨 "PNG 64색 120KB".
- 360px: 칩은 줄바꿈, 슬라이더·숫자 입력은 한 줄(1단계 `.pair` 재사용). 라디오·칩·체크박스 터치 영역 44px.

#### 16.2.4 상태·키

```js
settings.png = { reduce: false, colors: 256, dither: true, ditherStrength: 100 } // 새 필드
```

- `sanitizeSettings`: `reduce` 불리언, `colors` 2–256 정수, `dither` 불리언, `ditherStrength` 0–100 정수. 저장 키는 `lite-image:v1` 그대로(없는 필드는 기본값).
- 옛 저장값 이전: 1·2단계에서는 PNG일 때 `mode`가 무시됐으므로, 저장값에 `png` 필드가 없고 `format==='png' && mode==='target'`이면 `mode='quality'`로 읽는다(재방문 사용자의 PNG가 갑자기 손실 압축이 되지 않게).
- `normalizedSettings()`: PNG일 때 `mode`를 강제로 `'quality'`로 바꾸던 규칙을 고친다. PNG는 `mode`를 그대로 두고, 다음 경우에만 `palette` 필드를 **추가**한다.
  - `mode==='quality' && png.reduce` → `palette: { colors, dither: dither ? ditherStrength/100 : 0 }`
  - `mode==='target'` → `palette: { colors: 0, dither: … }` (색 수는 탐색으로 정한다)
  - 그 밖(무손실, 다른 형식)에는 `palette` 키 자체가 없다 → 1·2단계 `settingsKey()`와 같은 문자열. PNG 무손실이면 `mode`도 `'quality'`로 둔다(`mode==='target'`이 아니므로).
- `FORMATS.png`에 `hasTarget: true`를 더하고, 목표 용량 판정은 `hasQuality || hasTarget`으로 바꾼다(`ui-list.js`의 "품질 N으로 맞춤" 표시 판정 포함).

#### 16.2.5 처리 순서와 Worker

- `runJob`: … 리사이즈 → (JPEG면 알파 합성) → **PNG이고 `palette`가 있으면** `progress { stage:'quantize' }`("색 수 줄이는 중") → `quantize` → 인코드(OxiPNG, `effort` 수준). 양자화는 리사이즈 뒤에 한다(픽셀 수가 줄어 빠르고, 리사이즈가 새 색을 만들기 때문).
- 목표 용량(PNG): `target-size.js`에 `searchColors({ encode, targetBytes, candidates })`를 더한다.
  - 후보 `[256, 192, 128, 96, 64, 48, 32, 24, 16, 12, 8, 4, 2]`. 먼저 256(빠른 경로면 원래 색 수)으로 인코딩해 목표 이하면 끝. 아니면 후보 목록 위 이분 탐색(최대 4회 추가, 총 5회). 목표 이하 중 색이 가장 많은 것을 고른다.
  - 탐색 중 인코딩은 OxiPNG level 0(4000×3000에서 0.6초)으로 하고, 고른 색 수만 사용자 수준(`effort`)으로 한 번 더 인코딩해 두 결과 중 작은 것을 쓴다(수준이 높으면 보통 더 작으므로 목표를 지킨다).
  - 2색에서도 넘으면 가장 작은 결과 + `note: 'TARGET_UNREACHABLE'`(1단계 문구 재사용).
  - `progress { stage:'search', attempt, colors }` → 행 문구 "목표 용량 맞추는 중 (2번째, 64색)".
- `done`에 `colors`(실제 팔레트 크기, 팔레트를 안 쓰면 `null`)와 `exact`(빠른 경로 여부)를 더한다. PNG는 `quality`가 계속 100이다.
- Canvas 대체 경로(OxiPNG 로드 실패): 양자화한 픽셀을 `convertToBlob({type:'image/png'})`로 저장한다. 브라우저 인코더는 인덱스 PNG를 만들지 않으므로 행에 기존 "브라우저 기본 인코더 사용" 표시에 더해 "색 수를 줄여도 용량이 크게 줄지 않을 수 있습니다"를 붙인다.
- 메모리: 원본 RGBA 1개 + 히스토그램 18MB + 캐시 8MB. 양자화는 제자리 수정. 실패(RangeError)는 기존 `OUT_OF_MEMORY`.

### 16.3 결과를 클립보드로 복사

#### 16.3.1 브라우저 조사 결과(2026-12-11)

| 항목 | Chrome/Edge | Firefox | Safari |
|---|---|---|---|
| `navigator.clipboard.write` + `ClipboardItem` | 지원(이미지 76+) | 127+에서 기본 켜짐 | 13.1+ |
| 쓰기 가능한 이미지 형식 | `image/png`(필수 형식), `image/svg+xml`(일부). JPEG·WebP·AVIF는 `NotAllowedError` | `image/png` | `image/png` |
| `ClipboardItem.supports(type)` | 있음(121+) | 있음 | 최신만(기능 검사로 처리) |
| 사용자 활성화 | 클릭 등으로 문서에 포커스·활성화 필요, 권한 창 없음 | 사용자 활성화 필요 | 클릭/키 이벤트 처리 중에 `write()`를 **동기적으로** 호출해야 한다. 그 전에 `await`가 끼면 `NotAllowedError` |
| `ClipboardItem` 값에 Promise | 허용 | 허용 | 허용(권장 우회책: 값에 `Promise<Blob>`을 넘기고 `write()`는 즉시 호출) |
| 보안 문맥 | HTTPS·localhost만(GitHub Pages는 HTTPS) | 같음 | 같음 |

- 사양상 모든 브라우저가 반드시 지원하는 형식은 `text/plain`, `text/html`, `image/png` 셋이다(MDN `ClipboardItem.supports`). 그 밖의 이미지 형식은 `supports()`로 확인해야 하고, 실제로 지원하는 브라우저는 확인되지 않았다.
- 버전 숫자는 참고용이다. 구현은 버전이 아니라 기능 검사로 판정한다.
- 참고: MDN `Clipboard.write()`·`ClipboardItem.supports()`, WebKit 버그 222262·244812(비동기 경계 뒤 `write()` 거부와 Promise 우회책).

#### 16.3.2 구현 방식(`js/clipboard.js`)

```js
export function canCopyImage() // isSecureContext && navigator.clipboard?.write && typeof ClipboardItem === 'function'
export function clipboardTypeFor(mime) // 'image/png' 이거나 ClipboardItem.supports?.(mime) === true 면 mime, 아니면 'image/png'
export function copyResult(result) // 반드시 클릭/키 이벤트 처리기 안에서 await 없이 호출
```

- `copyResult`: `type = clipboardTypeFor(result.mime)`. 같으면 `blobP = Promise.resolve(result.blob)`, 다르면 `blobP = toPng(result.blob)`. 곧바로 `navigator.clipboard.write([new ClipboardItem({ [type]: blobP })])`를 호출하고 그 Promise를 돌려준다(`{ converted: type !== result.mime }`로 끝남). 처리기 안에서 이보다 앞에 `await`를 두지 않는다.
- `ClipboardItem` 생성자가 Promise 값을 거부하면(`TypeError`, 오래된 브라우저) 한 번만 "Blob을 먼저 만든 뒤 `write`"로 다시 시도한다(Chrome·Firefox는 활성화가 몇 초 유지되어 통한다).
- `toPng(blob)`: `createImageBitmap(blob, { premultiplyAlpha:'none', colorSpaceConversion:'none' })` → `OffscreenCanvas`(없으면 `<canvas>`)에 그려 `convertToBlob({ type:'image/png' })`/`toBlob`. 결과 픽셀은 디코드한 결과와 같다(무손실). 브라우저가 결과 형식을 못 읽으면(예: 오래된 Safari의 AVIF) 실패로 보고 안내한다. vendor 디코더는 불러오지 않는다(UI 모듈은 vendor를 import하지 않는다는 6절 규칙 유지).
- 복사하는 것은 "현재 결과"(`item.result`)다. [받기]와 같은 규칙: 새 설정으로 다시 처리 대기 중이어도 이전 결과가 있으면 그것을 복사한다(행 문구로 상태가 보임).

#### 16.3.3 화면·단축키

- 목록 행: [받기] 옆에 [복사](`data-act="copy"`). 결과가 없으면 숨김. 비교 뷰 머리: [이 이미지 편집] 옆에 [결과 복사](`id="cmp-copy"`).
- `canCopyImage()`가 거짓이면 두 버튼을 숨기고, 단축키를 누르면 토스트로 안내한다.
- 단축키: 목록 행(`li.row`) 또는 비교 영역(`#compare` 안, 분할 슬라이더 포함)에 포커스가 있고, 선택된 텍스트가 없고(`getSelection().isCollapsed`), 숫자·텍스트 입력에 포커스가 없을 때 `Ctrl/⌘+C` → 그 행(비교 영역은 선택 항목)의 결과 복사, `preventDefault()`. 키 이벤트도 사용자 활성화이므로 같은 함수를 쓴다. `Ctrl+Shift+C`는 브라우저 개발자 도구 단축키라 쓰지 않는다.
- 진행 중 표시: 버튼을 누르면 `aria-busy="true"`, 문구 "복사 중…"(PNG 변환이 있는 경우 최대 1–2초). 끝나면 원래대로.
- 토스트(`aria-live`)
  - PNG 결과: "결과 이미지를 복사했습니다"
  - 변환한 경우: "복사했습니다. 이 브라우저는 WebP를 클립보드에 그대로 넣을 수 없어, 붙여넣으면 PNG로 들어갑니다(화질은 같고 용량은 큼). 파일 그대로가 필요하면 [받기]를 쓰세요"
  - 원 형식 그대로 복사된 경우(supports 참): "결과 이미지를 WebP 그대로 복사했습니다"

#### 16.3.4 오류 처리

| 상황 | 처리·문구 |
|---|---|
| API 없음(HTTP, 오래된 브라우저) | 버튼 숨김. 단축키 시 "이 브라우저에서는 이미지 복사를 쓸 수 없습니다. [받기]로 저장하세요" |
| `NotAllowedError`(활성화 만료, 포커스 없음, 권한 거부) | "클립보드에 쓰지 못했습니다. 페이지를 한 번 누른 뒤 다시 시도하거나 브라우저의 클립보드 권한을 확인하세요" |
| PNG 변환 실패(디코드 불가·메모리) | "이 결과는 복사할 수 없습니다. [받기]로 저장하세요" |
| 결과 없음(처리 중·오류) | 버튼 숨김, 단축키 무시 |
| 연속 클릭 | 복사 중에는 같은 항목 재요청 무시 |

### 16.4 편집을 다른 이미지에 적용

#### 16.4.1 흐름

- 편집 복사: (a) 목록 행 메뉴 [편집 복사](편집된 항목만 활성), (b) 편집기 도구 패널 아래 [이 편집 복사](적용 전 현재 초안을 복사). 복사 내용은 메모리 변수 하나(`editClipboard`)에만 둔다(시스템 클립보드를 쓰지 않음, 새로고침하면 사라짐). 토스트 "편집을 복사했습니다(자르기·조정·필터 등)".
- 편집 붙여넣기: 다른 행 메뉴 [편집 붙여넣기…] → "적용할 항목" 대화상자 → [붙여넣기]. `editClipboard`가 없으면 비활성(`title` "먼저 다른 이미지에서 편집을 복사하세요").
- 모든 이미지에 적용: 편집된 행 메뉴 [이 편집을 모든 이미지에 적용…], 편집기 [이 편집 복사] 옆 [모든 이미지에 적용…](편집기를 적용·닫은 뒤 실행). 대상은 그 항목을 뺀 모든 항목(`DECODE_FAILED` 항목 제외).
- 적용 후 토스트 "편집을 3개 이미지에 적용했습니다 [되돌리기]"(5초). 되돌리기는 각 대상의 이전 `edits`로 한 번에 복구한다(그 사이 삭제된 항목은 건너뜀). 다음 토스트가 뜨면 이전 되돌리기 기회는 사라진다(1단계 토스트 규칙).

행 메뉴(새로 둠)

- 행 동작을 [받기] [복사] [편집] [⋯] [삭제]로 줄이고, [⋯](`aria-haspopup="menu"`, `aria-label="더 보기"`)에 [편집 복사] [편집 붙여넣기…] [이 편집을 모든 이미지에 적용…] [편집 초기화]를 넣는다(기존 행의 [편집 초기화] 버튼은 메뉴로 옮긴다. `편집됨` 배지는 그대로).
- 메뉴는 문서에 하나만 두고(`<div id="row-menu" role="menu" popover>`), 연 버튼 아래에 위치시킨다. Popover API가 없으면 같은 요소를 `hidden` 토글 + 바깥 클릭 닫기로 대체.
- 키보드: 행 포커스에서 `Shift+F10`·`ContextMenu` 키로 열기, `↑/↓` 이동, `Enter`/`Space` 실행, `Esc` 닫고 [⋯]로 포커스 복귀. 항목은 `role="menuitem"`, 비활성은 `aria-disabled="true"`.

"적용할 항목" 대화상자(`<dialog id="paste-edits">`)

```
편집 붙여넣기 · photo2.jpg   (모든 이미지면: "편집을 5개 이미지에 적용")
[✓] 자르기        1:1 (각 이미지 가운데 최대 영역으로 다시 계산)
[✓] 회전·뒤집기    오른쪽 90°, 좌우 뒤집기
[ ] 수평 맞추기    0°           ← 원본이 기본값이면 기본 해제
[✓] 조정          밝기 +20, 채도 +10
[✓] 필터          따뜻하게 80%
안내: 체크하지 않은 항목은 대상 이미지의 기존 편집을 유지합니다.
                                   [취소] [붙여넣기]
```

- 체크박스 5개(그룹). 기본값: 복사한 편집에서 기본값이 아닌 그룹만 체크. 기본값인 그룹도 체크할 수 있고, 체크하면 대상의 그 그룹을 기본값으로 되돌린다.
- 마지막 선택은 세션 동안 기억한다(저장하지 않음). 모두 해제면 [붙여넣기] 비활성.
- 각 줄 오른쪽에 요약 문구(위 예). 자르기 요약은 16.4.2 규칙에 따라 "비율 유지, 가운데 최대 영역" / "같은 상대 위치·크기" / "자르기 없음"으로 나타낸다.
- 360px: 전체 폭 시트, 버튼 44px. `Enter` = 붙여넣기, `Esc` = 취소, 포커스는 첫 체크박스에서 시작하고 닫으면 연 메뉴 버튼으로 돌아간다.

#### 16.4.2 적용 규칙(`js/edit-transfer.js`, 순수 함수)

`transferEdits(clip, targetEdits, W, H, groups)` → `canonicalEdits(결과)`. `W×H`는 대상의 원본 프레임(EXIF 반영) 크기, `groups = { crop, rotate, straighten, adjust, filter }`.

그룹과 필드

| 그룹 | 필드 |
|---|---|
| 자르기 | `crop`, `aspect`, `portrait` |
| 회전·뒤집기 | `rot`, `flipH`, `flipV` |
| 수평 맞추기 | `straighten` |
| 조정 | `adjust` 전체 |
| 필터 | `filter`(id, 강도) |

`clip = { edits: normalizeEdits(원본), Wp, Hp }`(원본 이미지의 기준 프레임 크기, 방향 판정용).

순서

1. `t = normalizeEdits(targetEdits)`.
2. 회전·뒤집기: `t`의 (rot, flipH, flipV)를 원본 값으로 맞추되, 편집기 버튼과 같은 `rotateEdits`/`flipEdits`를 조합해 바꾼다(회전 0~3회 × 좌우 뒤집기 0~1회 중 정규형이 원본과 같아지는 첫 조합). 그래서 자르기를 붙이지 않을 때 대상의 기존 자르기·수평이 화면에서 보던 대로 같이 돈다.
3. 수평: `t.straighten = clip.straighten`.
4. 조정·필터: 값 복사.
5. 자르기(체크했을 때):
   - 원본 `crop === null` → `t.crop = null`(자르기 없음).
   - `aspect`가 `free`·`original` → 비율 좌표(0~1) `crop`을 그대로 쓴다. 상대 위치·크기가 같으므로 `original`은 대상 자기 비율을 유지한다. 예: `{x:.1, y:.1, w:.5, h:.5}` → 4000×3000에서 2000×1500 @(400,300), 1920×1080에서 960×540 @(192,108).
   - 고정 비율(1:1·4:3·3:2·16:9) → 위치·크기는 버리고 **대상 기준 프레임 중앙의 그 비율 최대 사각형**으로 다시 계산한다: `g = makeGeom(t, W, H)`, `r = maxRectForAspect(g, Wp/2, Hp/2, a)`, `t.crop = r / (Wp, Hp)`. 수평 맞춤이 있으면 빈 모서리 없는 최대 영역이 된다(15.4절 유효 조건).
   - 고정 비율의 가로/세로 방향: 원본에서 자르기 방향(`portrait`)이 원본 프레임 방향과 같았으면(가로 사진에 4:3, 세로 사진에 3:4) 대상도 **대상 프레임 방향**을 따른다. 달랐으면(가로 사진에서 일부러 3:4) 대상 프레임과 반대 방향. 정사각 프레임은 가로로 본다. 1:1은 방향 없음.
6. 마무리 보정: 자르기를 붙이지 않았어도 회전·수평이 바뀌어 대상의 사각형이 유효하지 않으면 `shrinkToValid`(중심·비율 유지 축소, 15.4절)로 고친다. 최종 정수 px는 기존 `resolveCrop`이 정하므로 Worker·미리보기와 같은 결과가 나온다.
7. `canonicalEdits`로 정리한다. 결과가 대상의 기존 `editsKey`와 같으면 그 항목은 재처리하지 않는다(예: 4:3 사진에 4:3 자르기 → 전체 프레임 → `crop=null`).

대상 크기를 모를 때: `item.srcWidth`가 0(아직 디코드 전)이면 `createImageBitmap(file, { imageOrientation:'from-image' })`로 크기만 읽고 바로 `close()`한다. 실패하면 그 항목은 건너뛰고 결과 토스트에 "2개는 읽을 수 없어 건너뛰었습니다"를 붙인다.

#### 16.4.3 큐 변경

- `queue.js`에 `setEditsMany(pairs, { select = false })`를 더한다: 항목마다 `setEdits`와 같은 갱신(키 비교, 처리 중이면 취소, `queued`)을 하되 `emit`·`pump`는 마지막에 한 번. 일괄 적용은 선택 항목을 바꾸지 않는다. 기존 `setEdits(id, edits)`는 `setEditsMany([[id, edits]], { select: true })`를 부른다(동작 동일).
- 처리 순서는 1단계 규칙 그대로(선택 항목 먼저, 그다음 목록 순서).

### 16.5 용도별 프리셋

#### 16.5.1 기본 프리셋(이름·값은 자체로 정함, 특정 서비스 이름·로고 없음)

| id | 이름 | 형식 | 방식 | 품질/목표/색 | 크기 줄이기 | 기타 |
|---|---|---|---|---|---|---|
| `sns` | SNS 게시물 1080px | JPEG | 품질 | 82 | 최대 1080 × (빈칸) | progressive |
| `blog` | 블로그 1MB 이하 | JPEG | 목표 용량 | 950KB | 최대 1920 × 1920 | progressive. 950KB = 972,800바이트라 10진 1MB(1,000,000바이트) 기준에도 맞음 |
| `thumb` | 썸네일 400px | WebP | 품질 | 75 | 최대 400 × 400 | method 4 |
| `web` | 웹용 WebP 1920px | WebP | 품질 | 80 | 최대 1920 × 1920 | method 4 |
| `png-min` | 무손실 PNG 최소화 | PNG | 무손실 | — | 원본 크기 | 최적화 수준 3 |
| `png-256` | 화면 캡처 PNG 256색 | PNG | 색 수 줄이기 | 256색, 디더링 끔 | 원본 크기 | 최적화 수준 2(글자·평면 UI는 디더링 없이 더 깨끗하고 작다) |

- 정의는 `js/presets.js`의 `BUILTIN_PRESETS` 배열 하나에 둔다.

#### 16.5.2 프리셋이 담는 값과 일치 판정

- 프리셋 값 = 압축 설정 중 "그 형식에 영향을 주는 값"만: `{ format, mode, quality(그 형식), targetKB, resize, effort(그 형식), jpegProgressive, background, png }`. 편집값·테마는 담지 않는다.
- 적용: 현재 `settings`에 위 값을 덮어쓴다(`quality[format]`, `effort[format]`만 바꾸고 다른 형식의 마지막 값은 유지). 그 뒤 `emit('settings')` → 1단계와 같이 400ms 뒤 모든 항목 재처리. `lastPresetId`를 저장한다.
- 일치 판정은 저장된 "선택 상태"가 아니라 **값 비교**로 한다: `presetKey(s)` = `settingsKey(s)`에 더해 쓰지 않는 리사이즈 값(`mode='max'`면 `percent`, `percent`면 `maxWidth/maxHeight`, `none`이면 셋 다)을 지운 문자열. 현재 설정의 `presetKey`와 같은 프리셋이 있으면 그것이 선택 상태(같은 값이 여럿이면 `lastPresetId` 우선, 없으면 목록 순서 첫째). 없으면 "사용자 지정".
  → 프리셋을 고른 뒤 아무 값이나 바꾸면 자동으로 "사용자 지정"이 되고, 값을 되돌리면 다시 그 프리셋이 선택된다. 새로고침 후에도 같은 판정이 나온다.

#### 16.5.3 사용자 프리셋

- `localStorage` 키 `lite-image:presets:v1` = `{ v: 1, items: [{ id: 'u-<base36 시각>', name, values }] }`. 최대 20개. 이름 1–30자(앞뒤 공백 제거), 같은 이름이면 " (2)"를 붙인다. 읽을 때 `values`는 `sanitizeSettings`를 거친다(손상·옛 형식은 그 항목만 버림).
- [현재 설정을 프리셋으로 저장]: 이름 입력 대화상자(기본 이름 "내 프리셋 N"). 같은 값의 프리셋이 이미 있으면 "‘썸네일 400px’과 값이 같습니다. 그래도 저장할까요?"를 같은 대화상자 안에 보이고 저장은 허용.
- 이름 변경·삭제: 프리셋 관리 대화상자에서. 삭제는 바로 하고 토스트 [되돌리기](원래 위치로 복구). 기본 프리셋은 이름 변경·삭제 불가(버튼 없음).
- `localStorage` 쓰기 실패(용량·사생활 모드): 메모리에만 두고 토스트 "브라우저 저장소에 쓸 수 없어 이 창을 닫으면 프리셋이 사라집니다".

#### 16.5.4 화면

설정 패널 맨 위, "출력 형식" 위:

```
프리셋  [SNS 게시물 1080px] [블로그 1MB 이하] [썸네일 400px] [웹용 WebP 1920px]
        [무손실 PNG 최소화] [화면 캡처 PNG 256색] | [내 프리셋 1] … [⚙ 관리]
        현재: 사용자 지정                       ← aria-live="polite"
```

- 칩들은 `role="radiogroup"`(방향키 이동, 선택 칩 `aria-checked="true"`). "사용자 지정"이면 어떤 칩도 선택되지 않고 아래 줄에 "현재: 사용자 지정"과 [이 설정 저장] 링크 버튼이 나온다.
- 칩에 `title`로 값 요약("JPEG 품질 82 · 가로 최대 1080px").
- 360px: 칩 줄바꿈(가로 스크롤 없음), 칩 높이 44px. 사용자 프리셋은 기본 프리셋 뒤에 구분선과 함께.
- [⚙ 관리](`aria-haspopup="dialog"`) → `<dialog id="presets-dialog">`: 사용자 프리셋 목록(이름, 값 요약, [이름 변경] [삭제]), [현재 설정을 프리셋으로 저장]. 이름 변경은 그 줄에서 바로 텍스트 입력(`Enter` 확정, `Esc` 취소).

### 16.6 상태 모델·키 변경 요약

```js
state.settings.png = { reduce, colors, dither, ditherStrength }   // 16.2.4, lite-image:v1 에 저장
state.presets = { user: [...], lastPresetId }                       // lite-image:presets:v1 (lastPresetId 는 lite-image:v1 에)
// 메모리만
editClipboard = null | { edits, Wp, Hp, name }
item.result.colors = null | number; item.result.exact = boolean     // PNG 색 수 줄이기
```

- `settingsKey()`: PNG 무손실·JPEG·WebP·AVIF는 1·2단계와 같은 문자열(단위 테스트로 고정). PNG `palette`/목표 용량일 때만 `palette` 필드가 붙는다. `itemKey`는 그대로(`settingsKey() + '|' + editsKey`).
- 프리셋 적용은 `settings` 변경일 뿐이라 큐·키 규칙이 따로 없다. 편집 붙여넣기는 `editsKey` 변경이라 그 항목만 재처리.
- 클립보드 복사는 상태를 바꾸지 않는다.

### 16.7 Worker 프로토콜 변경

메인 → Worker `job.settings`(정규화 설정) 추가 필드

| 필드 | 값 | 조건 |
|---|---|---|
| `palette` | `{ colors: 2–256 \| 0, dither: 0–1 }` | PNG이고 색 수 줄이기(`colors` 지정) 또는 목표 용량(`colors: 0`)일 때만 있음 |
| `mode` | `'target'` | 이제 PNG에도 올 수 있다 |

Worker → 메인

| type | 바뀐 점 |
|---|---|
| `progress` | `stage`에 `'quantize'` 추가. PNG 목표 용량 탐색 때 `quality` 대신 `colors` |
| `done` | `colors`(number \| null), `exact`(boolean) 추가. `note`에 `'CANVAS_NO_PALETTE'`(Canvas 대체로 인덱스 PNG를 못 만듦) 추가 |
| `error` | 변경 없음(양자화 메모리 부족은 `OUT_OF_MEMORY`) |

미리보기 Worker(`preview-worker.js`)는 바뀌지 않는다. 클립보드·편집 붙여넣기·프리셋은 Worker 프로토콜과 무관하다.

### 16.8 파일 목록

| 파일 | 구분 | 내용 |
|---|---|---|
| `js/quantize.js` | 새 | `quantize`, `createQuantizer`(16.2.2). 순수 함수, Worker·Node 공용 |
| `js/clipboard.js` | 새 | `canCopyImage`, `clipboardTypeFor`, `copyResult`, `toPng` |
| `js/edit-transfer.js` | 새 | `transferEdits`, 그룹 정의, 요약 문구 `describeGroups`. 순수 함수(`edit-geom` 사용) |
| `js/presets.js` | 새 | `BUILTIN_PRESETS`, `presetValues(s)`, `applyPreset(s, p)`, `presetKey(s)`, `matchPreset`, 사용자 프리셋 읽기·쓰기(`localStorage` 접근은 주입 가능하게 해 Node 테스트) |
| `js/ui-presets.js` | 새 | 프리셋 칩·"사용자 지정" 표시·관리 대화상자 |
| `js/ui-menu.js` | 새 | 행 [⋯] 메뉴(popover, 키보드) |
| `js/ui-paste-edits.js` | 새 | "적용할 항목" 대화상자 |
| `js/worker.js` | 변경 | `quantize` 단계, PNG 목표 용량 탐색, `done.colors/exact` |
| `js/target-size.js` | 변경 | `searchColors` 추가(`searchQuality` 그대로) |
| `js/codecs.js` | 변경 | `FORMATS.png.hasTarget`, PNG 인코더에 수준 인자 덮어쓰기(탐색용 level 0) |
| `js/state.js` | 변경 | `settings.png`, `sanitizeSettings`, `normalizedSettings`의 `palette`, `lastPresetId` 저장 |
| `js/queue.js` | 변경 | `setEditsMany`, `result.colors/exact` 저장 |
| `js/ui-settings.js` | 변경 | PNG 방식 라디오, 색 수·디더링 컨트롤 |
| `js/ui-list.js` | 변경 | [복사], [⋯] 메뉴, 색 수 문구, `quantize`·색 수 탐색 진행 문구, `Ctrl+C` |
| `js/ui-compare.js` | 변경 | [결과 복사], 라벨 "PNG 64색" |
| `js/ui-editor.js` | 변경 | [이 편집 복사], [모든 이미지에 적용…] |
| `js/main.js` | 변경 | 연결(복사·메뉴·붙여넣기·프리셋), 일괄 되돌리기 토스트 |
| `index.html` | 변경 | 프리셋 영역, PNG 방식 블록, `#cmp-copy`, `#row-menu`, `#paste-edits`, `#presets-dialog` |
| `css/app.css` | 변경 | 칩·메뉴·대화상자, 360px 줄바꿈, 다크모드 변수 재사용 |
| `tests/quantize.test.mjs`, `tests/edit-transfer.test.mjs`, `tests/presets.test.mjs`, `tests/state-key.test.mjs`, `tests/target-size.test.mjs` | 새 | 16.10 수치 검증 |
| `qa/inspect.html` | 변경 | PNG 청크 분석(IHDR bit depth·color type, PLTE 항목 수, tRNS 유무), 고유 색 수, [클립보드에서 읽기](`navigator.clipboard.read()` → 크기·픽셀 차이) |
| `qa/fixtures.html` | 변경 | `gradient-4000x3000.png`(부드러운 그라데이션, 디더링 확인용), `ui-capture-1280x800.png`(평면 색+글자), `few-colors-37.png`(정확히 37색) 추가 |
| `README.md` | 변경 | 네 기능 안내 |

의존 방향 추가: `worker → quantize`, `ui-list·ui-compare → clipboard`, `ui-paste-edits → edit-transfer → edit-geom`, `ui-presets → presets → state`. UI 모듈은 여전히 vendor를 import하지 않는다.

### 16.9 오류·경계 조건

| 상황 | 처리 |
|---|---|
| 원래 색이 N 이하 | 양자화 생략(무손실), 행 "원래 37색이라 그대로 저장(무손실)" |
| 투명 PNG + 색 수 줄이기 | 알파 0은 한 색 `(0,0,0,0)`, 반투명 유지(`tRNS`). 투명 경계에 색 번짐 없음 |
| 색 수 2 | 정상 처리(1비트 팔레트 가능). 디더링이 있으면 망점 형태 |
| PNG 목표 용량이 2색으로도 안 됨 | 가장 작은 결과 + 1단계 `TARGET_UNREACHABLE` 문구 |
| OxiPNG 로드 실패 | Canvas 대체 + `CANVAS_NO_PALETTE` 안내 |
| 클립보드 API 없음·거부·변환 실패 | 16.3.4 |
| 편집 붙여넣기 대상이 디코드 실패 | 대상에서 제외, 토스트에 건너뛴 수 |
| 붙여넣기 결과가 대상 기존 편집과 같음 | 재처리 없음, 되돌리기 목록에서도 제외 |
| 일괄 적용 중 항목 삭제 | 되돌리기 시 없는 항목은 건너뜀 |
| 편집 붙여넣기 대상이 편집기에서 열려 있음 | 모달이라 UI로는 불가. 코드상 발생하면 그 항목은 건너뜀 |
| 프리셋 저장소 손상 | 그 항목만 버리고 나머지 사용 |
| 프리셋 20개 초과 저장 | 저장 버튼 비활성 + "프리셋은 20개까지 저장할 수 있습니다" |
| 프리셋이 PNG 색 수 줄이기인데 형식 전환 | 형식 전환은 일반 설정 변경이므로 "사용자 지정"으로 바뀜 |

### 16.10 QA 체크리스트(수용 기준)

1·2단계(13절, 15.12절) 항목은 모두 다시 통과해야 한다. 수치 검증 도구: `node --test tests/`, `qa/fixtures.html`, `qa/inspect.html`.

단위 테스트(`node --test tests/`)

- [ ] `state-key`: 기본 설정(WebP 75)과 JPEG·AVIF·PNG 무손실의 `settingsKey()` 문자열이 1·2단계 값(테스트에 문자열로 고정)과 같다. PNG 색 수 줄이기만 `"palette"`를 포함한다.
- [ ] `quantize`: 무작위 RGBA 256×256(시드 고정)을 N ∈ {2, 16, 64, 256}으로 줄이면 고유 RGBA 수 ≤ N. 알파 0 픽셀은 모두 `(0,0,0,0)`, 원본 알파 > 0인 픽셀의 결과 알파 > 0. 같은 입력 두 번 → 바이트 동일.
- [ ] `quantize`: 정확히 37색 이미지를 N=256으로 → `exact: true`, 픽셀 차이 0.
- [ ] `quantize`: 4000×3000 그라데이션+잡음에서 256색 PSNR ≥ 28dB(디더 없음), 시간 출력(Node 기준 1초 이하 목표, 실패 조건 아님).
- [ ] `target-size.searchColors`: 가짜 인코더(크기 = 색 수 × 1000)에서 목표 64,500 → 64색, 최대 5회 호출. 목표 1,000 → 2색 + `TARGET_UNREACHABLE`.
- [ ] `edit-transfer`: 원본 1:1 자르기를 4000×3000, 3000×4000, 1920×1080 대상에 → `resolveCrop` 결과 3000×3000, 3000×3000, 1080×1080이고 중앙(좌우·상하 여백 차 ≤ 1px).
- [ ] `edit-transfer`: 가로 원본(4000×3000)의 4:3 → 세로 대상 3000×4000에서 3:4(전체 프레임 → `crop=null`), 1920×1080 대상에서 1440×1080. 가로 원본에서 일부러 세로 3:4를 쓴 경우 → 1920×1080 대상에서도 세로 3:4 최대 810×1080.
- [ ] `edit-transfer`: 자유 `{x:.1,y:.1,w:.5,h:.5}` → 4000×3000에서 2000×1500 @(400,300), 1920×1080에서 960×540 @(192,108).
- [ ] `edit-transfer`: 수평 10° + 1:1을 4000×3000에 → 결과 네 꼭짓점 역변환이 원본 안(15.4절 유효 조건).
- [ ] `edit-transfer`: 조정만 체크 → 대상의 자르기·회전·필터 값이 그대로(`editsKey` 비교). 회전만 체크(대상에 자유 자르기 있음) → 대상 자르기가 `rotateEdits`와 같은 방식으로 돈다.
- [ ] `presets`: 각 기본 프리셋 적용 후 `matchPreset` = 그 프리셋. 품질 1 변경 → `null`(사용자 지정). 되돌리면 다시 그 프리셋. 쓰지 않는 리사이즈 값(`percent`)만 다르면 같은 프리셋.
- [ ] `presets`: 손상된 저장값(JSON 아님, `items` 아님, 값 범위 밖) → 예외 없이 정리. 21번째 저장 거부. 같은 이름 → " (2)".

PNG 색 수 줄이기(브라우저)

- [ ] `photo-4000x3000.jpg` → PNG [색 수 줄이기] 256, 리사이즈 원본: `qa/inspect.html`에서 고유 색 수 ≤ 256, `IHDR` color type 3, bit depth 8, `PLTE` 항목 ≤ 256. 같은 이미지 무손실 PNG보다 50% 이상 작다.
- [ ] 색 수 16 → 고유 색 ≤ 16, bit depth ≤ 4(color type 3 또는 회색이면 0). 2색 → 고유 색 ≤ 2.
- [ ] `alpha-300x200.png` 64색 → 결과에 `tRNS` 있음, 알파 0 영역은 그대로 투명, 가장자리에 검은/흰 테 없음.
- [ ] `few-colors-37.png` 256색 → 행 "원래 37색이라 그대로 저장(무손실)", 원본과 픽셀 차이 0.
- [ ] `gradient-4000x3000.png` 32색: 디더링 켜기는 계단(띠)이 눈에 띄게 줄고, 끄기는 띠가 보인다(스크린샷 2장 비교). 강도 0 = 끄기와 픽셀 차이 0.
- [ ] PNG [목표 용량] 300KB(`photo` 1920 리사이즈) → 결과 ≤ 300KB 또는 안내, 행에 "N색으로 맞춤", 진행 문구에 시도 횟수·색 수. 시도 5회 이하.
- [ ] PNG [무손실 최적화]로 돌리면 결과가 1단계 PNG 결과와 바이트까지 같다.
- [ ] 4000×3000 색 수 줄이기 중 페이지 스크롤·슬라이더가 멈추지 않는다. 처리 시간 기록(양자화 1.5초 이하 목표).
- [ ] OxiPNG wasm 요청을 막으면 Canvas 경로 + "색 수를 줄여도 용량이 크게 줄지 않을 수 있습니다" 표시.

클립보드 복사

- [ ] Chrome·Edge·Firefox(127+)·Safari: PNG 결과 행 [복사] → 토스트 → `qa/inspect.html` [클립보드에서 읽기]에서 `image/png`, 크기가 결과 해상도와 같고 결과 PNG와 픽셀 차이 0(차이가 있으면 브라우저·값 기록). 그림판·문서 편집기에 붙여넣어도 같은 크기.
- [ ] WebP·JPEG·AVIF 결과 [복사] → PNG로 들어가고 "붙여넣으면 PNG로 들어갑니다" 안내. 붙여넣은 이미지 크기 = 결과 해상도, 결과 파일을 디코드한 픽셀과 차이 0.
- [ ] lite-image 자신에 `Ctrl+V`로 붙여넣으면 새 항목으로 들어오고 해상도가 같다.
- [ ] 행·비교 영역 포커스에서 `Ctrl/⌘+C`가 복사한다. 숫자 입력이나 텍스트 선택 중 `Ctrl+C`는 평소대로 텍스트 복사.
- [ ] Safari: 클릭 1번으로 복사되고 `NotAllowedError`가 없다(Promise 방식 확인). 4000×3000 WebP → PNG 변환 복사도 성공.
- [ ] `http://`(보안 문맥 아님)로 열면 [복사] 버튼이 없고 단축키에 안내 토스트. DevTools에서 클립보드 권한을 차단하면 거부 안내.
- [ ] 복사 중 네트워크 요청 0건.

편집 일괄 적용

- [ ] 4000×3000·3000×4000·1920×1080 세 장: 첫 장에 1:1 + 밝기 +20 → [이 편집을 모든 이미지에 적용] → 결과 해상도 3000×3000, 3000×3000, 1080×1080(PNG·원본 크기). 각 결과 비율 1.000.
- [ ] 같은 세 장에 4:3(가로 원본) → 3000×4000 대상은 3000×4000(3:4), 1920×1080 대상은 1440×1080. 비율 = 4/3 또는 3/4(±0.001).
- [ ] [조정]만 체크해 붙여넣기 → 대상의 기존 자르기 해상도가 유지되고 밝기만 바뀐다(`gray128` 대상 → 157±1).
- [ ] 붙여넣은 대상만 다시 처리되고, 값이 같아진 대상(재처리 없음)은 상태가 바뀌지 않는다.
- [ ] 토스트 [되돌리기] → 모든 대상의 `editsKey`가 적용 전과 같고 결과도 이전 해상도로 돌아온다.
- [ ] 편집기 [이 편집 복사]는 적용 전 초안을 복사한다(편집기 취소 후에도 붙여넣기 가능).
- [ ] 키보드만으로: 행 포커스 → `Shift+F10` → 메뉴 → [편집 붙여넣기…] → 체크박스 → `Enter`, 포커스가 메뉴 버튼으로 돌아온다.

프리셋

- [ ] [썸네일 400px] → 설정 패널이 WebP·품질 75·최대 400×400으로 바뀌고 4000×3000 결과가 400×300. [SNS 게시물 1080px] → 4000×3000이 1080×810, 3000×4000이 1080×1440, JPEG.
- [ ] [블로그 1MB 이하] → 모든 결과 ≤ 972,800바이트(또는 안내). [화면 캡처 PNG 256색] → PNG 색 수 줄이기 256, 디더링 꺼짐.
- [ ] 프리셋 선택 후 품질을 바꾸면 칩 선택이 풀리고 "현재: 사용자 지정". 값을 원래대로 돌리면 다시 선택된다.
- [ ] 사용자 프리셋 저장 → 새로고침 후에도 있고 선택 상태가 맞다. 이름 변경·삭제·삭제 되돌리기. 기본 프리셋은 삭제·이름 변경 버튼이 없다.
- [ ] 프리셋 적용은 편집값을 바꾸지 않는다(편집된 항목은 편집 유지 + 새 설정으로 재처리).

공통

- [ ] 360×640: 프리셋 칩·PNG 컨트롤·행 동작([받기][복사][편집][⋯][삭제])·대화상자에 가로 스크롤이 없고 터치 영역 44px 이상.
- [ ] 다크모드 자동·수동에서 칩 선택 상태, 메뉴, 대화상자 대비가 읽기 쉽다.
- [ ] 첫 화면 로드 시 `.wasm` 요청 없음, 외부 도메인 요청 0건(새 기능을 모두 써 본 뒤에도).
- [ ] `node --test tests/` 통과(기존 4개 + 새 5개).

- QA 후속: 600px 이하에서 행 버튼·형식 세그·숫자 입력도 44px 이상. 모달 대화상자가 열려 있으면 토스트를 열린 대화상자 안으로 옮겨(닫히면 본문으로 복귀) 되돌리기 버튼이 가려지지 않게 한다(동작 토스트는 8초).
