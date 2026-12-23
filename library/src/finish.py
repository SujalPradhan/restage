"""python finish.py <render.png> <library_dir> <products|scenes> <id>: writes the compressed image and its thumbnail."""
import sys
from PIL import Image

src, lib, kind, name = sys.argv[1:]
im = Image.open(src)
if kind == "products":
    im = im.convert("RGBA")
    im.putalpha(im.getchannel("A").point(lambda a: 0 if a < 3 else a))
    clear = Image.new("RGBA", im.size)
    clear.paste(im, (0, 0), im.getchannel("A").point(lambda a: 255 if a else 0))
    clear.save(f"{lib}/products/{name}.png", optimize=True)
    clear.resize((320, 320), Image.LANCZOS).save(f"{lib}/products/thumbs/{name}.png", optimize=True)
else:
    im = im.convert("RGB")
    im.save(f"{lib}/scenes/{name}.jpg", quality=86, optimize=True, progressive=True)
    im.resize((320, 180), Image.LANCZOS).save(f"{lib}/scenes/thumbs/{name}.jpg", quality=84, optimize=True)
