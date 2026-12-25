# 오픈소스 라이선스 고지 (Third-Party Licenses)

「에어산출 PRO」(저장소: `kiyoung762-design/cad-ac-takeoff`)는 아래 오픈소스 소프트웨어를 포함하여 배포됩니다.

## 1. @mlightcad/libredwg-web (v0.10.0) — GPL-3.0

- 저작자: MLight Lee (`mlight.lee@outlook.com`)
- 저장소: https://github.com/mlightcad/libredwg-web
- 라이선스: **GNU General Public License v3.0**
- 포함 파일:
  - `vendor/libredwg/dist/libredwg-web.js`
  - `vendor/libredwg/wasm/libredwg-web.js`
  - `vendor/libredwg/wasm/libredwg-web.wasm`
- 이 라이브러리는 내부에 [GNU LibreDWG](https://www.gnu.org/software/libredwg/) (GPL-3.0)를 WebAssembly로 빌드해 포함합니다.
- 브라우저 안에서 DWG/DXF 파일을 읽고 DWG → DXF 변환을 수행합니다.

> 본 앱은 GPL-3.0 라이브러리(`@mlightcad/libredwg-web`)를 링크·번들하여 배포하므로,
> GPL-3.0 조건에 따라 **에어산출 PRO 전체 소스 코드를 동일 라이선스(GPL-3.0)로 공개**합니다.
> 소스: https://github.com/kiyoung762-design/cad-ac-takeoff · 라이선스 전문: [`LICENSE`](./LICENSE)

## 2. SheetJS Community Edition (xlsx v0.18.5) — Apache-2.0

- 저작자: SheetJS LLC
- 저장소: https://github.com/SheetJS/sheetjs
- 라이선스: Apache License 2.0
- 포함 파일: `vendor/xlsx.full.min.js`
- 엑셀(.xlsx) 파일 생성에 사용합니다.

---

에어산출 PRO — 다온소프트 (DAONSOFT) · 사업자등록번호 428-17-02859 · kiyoung762@gmail.com
