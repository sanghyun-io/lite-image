# lite-image

브라우저 안에서 이미지를 **JPEG(MozJPEG) · WebP · AVIF · PNG(OxiPNG)** 로 바꾸고 용량을 줄이는 정적 웹 페이지입니다.
이미지는 서버로 전송되지 않습니다. 빌드 단계가 없는 순수 ES 모듈이라 GitHub Pages에 그대로 올라갑니다.

- 배포 주소: https://sanghyun-io.github.io/lite-image/
- 설계 문서: [SPEC.md](./SPEC.md)

## 사용법

1. 이미지를 끌어다 놓거나, `이미지 선택` 버튼, 또는 `Ctrl+V`로 붙여넣습니다. 여러 장 가능합니다.
2. 출력 형식과 압축 방식을 고릅니다. 설정은 모든 이미지에 공통으로 적용되고, 바꾸면 자동으로 다시 처리합니다.
3. 목록에서 원본 대비 용량과 감소율을 확인하고, 행을 눌러 원본/결과 비교 슬라이더로 봅니다.
4. 개별 `받기` 또는 `모두 받기(zip)`.

## 기능

- 출력 형식: JPEG, WebP, AVIF, PNG(무손실 최적화)
- 압축 방식: 품질 지정 / 목표 용량(KB 이하가 되는 가장 높은 품질을 이분 탐색)
- 크기 줄이기: 최대 가로·세로, 비율(%). 확대하지 않음(lanczos3)
- 고급: 압축 노력, 점진적 JPEG, 투명 배경 채움 색
- 원본↔결과 비교 슬라이더(마우스·터치·키보드), 합계 표시, 무압축 zip 일괄 받기
- 다크모드(자동/수동), 설정 저장(localStorage, 이미지는 저장하지 않음)
- 변환은 Web Worker에서 하므로 큰 이미지에서도 화면이 멈추지 않음

주의: 다시 인코딩하면 EXIF·GPS 같은 메타데이터가 지워집니다. 사진 방향은 픽셀에 미리 반영됩니다.

## 한계

- GitHub Pages는 COOP/COEP 헤더를 설정할 수 없어 멀티스레드 wasm을 쓰지 못합니다(단일 스레드, AVIF 인코딩은 느릴 수 있음).
- wasm 코덱을 불러오지 못하면 JPEG·WebP·PNG는 브라우저 기본 인코더로 대신하고(압축률 낮음), AVIF는 오류로 안내합니다.
- 자르기·회전·필터, 애니메이션 GIF, HEIC(브라우저가 못 읽는 경우), 이미지별 다른 설정은 이번 범위가 아닙니다.

## 로컬 실행

정적 서버면 무엇이든 됩니다. 하위 경로 동작을 확인하려면 상위 폴더에서 서비스하세요.

```
cd ..            # lite-image 의 상위 폴더
npx http-server -p 8080
# http://localhost:8080/lite-image/
```

## vendor 갱신(개발자용)

사이트 실행에는 필요 없습니다. jSquash 버전을 올릴 때만 합니다.

```
npm install
node scripts/vendor.mjs
```

`scripts/vendor.mjs`가 필요한 파일만 `vendor/`로 복사하고(멀티스레드 파일 제외) import 경로를 상대 경로로 바꿉니다. 결과는 커밋합니다.

## 라이선스와 출처

- 이 저장소의 직접 작성 코드: 개인 프로젝트(라이선스 미지정)
- 동작과 처리 흐름은 [squoosh](https://github.com/GoogleChromeLabs/squoosh)(Apache-2.0)를 참고했습니다. 이름·로고·문구·디자인은 사용하지 않았습니다.
- 코덱은 [jSquash](https://github.com/jamsinclair/jSquash)(Apache-2.0)와 그 안의 MozJPEG, libwebp, libavif, OxiPNG 등을 사용합니다. 전문은 [NOTICE](./NOTICE)와 `vendor/LICENSES/`에 있습니다.
