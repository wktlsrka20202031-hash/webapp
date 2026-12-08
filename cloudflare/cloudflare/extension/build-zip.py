# 확장 프로그램 폴더를 public/downloads/copy-capture-helper.zip 으로 묶는다. (확장 프로그램을 고친 뒤 꼭 다시 실행)
import pathlib, zipfile
root = pathlib.Path(__file__).parent
out = root.parent / "public" / "downloads" / "copy-capture-helper.zip"
files = ["manifest.json", "background.js", "bridge.js", "icon16.png", "icon48.png", "icon128.png"]
with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
    for f in files:
        z.write(root / f, f"copy-capture-helper/{f}")
print("wrote", out)
