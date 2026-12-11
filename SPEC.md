# lite-image SPEC (1단계: 형식 변환 + 용량 줄이기)

작성일: 2026-12-11
상태: 구현 전 설계안
범위: 이미지 형식 변환, 재압축, 리사이즈, 목표 용량 맞추기. 자르기·회전·필터 같은 편집은 이번 범위가 아니다.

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

## 14. 1단계 범위 밖

자르기·회전·필터, 확대/이동 비교, 이미지별 다른 설정, 팔레트 축소, JPEG XL·GIF 애니메이션, 멀티스레드(coi-serviceworker 등), 오프라인(PWA), 메타데이터 보존 옵션.
