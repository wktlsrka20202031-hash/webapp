# 확장 프로그램 폴더를 public/downloads/copy-capture-helper.zip 으로 묶는다. (확장 프로그램을 고친 뒤 꼭 다시 실행)
import json, pathlib, zipfile
root = pathlib.Path(__file__).parent
out = root.parent / "public" / "downloads" / "copy-capture-helper.zip"
files = ["manifest.json", "background.js", "bridge.js", "icon16.png", "icon48.png", "icon128.png"]
with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
    for f in files:
        z.write(root / f, f"copy-capture-helper/{f}")
print("wrote", out)
# 사이트가 '새 버전 있어요'를 알릴 수 있게 최신 버전 번호를 함께 적어 둔다
ver = json.loads((root / "manifest.json").read_text())["version"]
(out.parent / "helper-version.json").write_text(json.dumps({"version": ver}) + "\n")
print("version", ver)
