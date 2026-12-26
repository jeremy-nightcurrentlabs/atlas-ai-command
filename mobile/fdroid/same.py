"""Is the app F-Droid built the same as ours? Our signature is put on their file, as F-Droid does it, and has to fit.
When it does not, this names the files inside that differ, and where.
  python same.py <our signed .apk> <their unsigned .apk>        (needs fdroidserver and apksigner)"""
import sys, tempfile, zipfile
from fdroidserver import common

ours, theirs = sys.argv[1:3]
common.get_config()
with tempfile.TemporaryDirectory() as folder:
    wrong = common.verify_apks(ours, theirs, folder)
if not wrong:
    print('The same: our signature fits on the file F-Droid built.')
    sys.exit(0)
print(f'Not the same: {wrong}')

with zipfile.ZipFile(ours) as a, zipfile.ZipFile(theirs) as b:
    first, second = ({x.filename: x for x in z.infolist()} for z in (a, b))
    for name in sorted(first.keys() ^ second.keys()):
        print(f'only in {"ours" if name in first else "theirs"}: {name}')
    for name in [x for x in first if x in second]:
        one, two = first[name], second[name]
        if one.CRC != two.CRC:
            x, y = a.read(name), b.read(name)
            at = next((i for i, (p, q) in enumerate(zip(x, y)) if p != q), min(len(x), len(y)))
            print(f'{name}: {len(x)} and {len(y)} bytes, different from byte {at}')
            for who, data in (('ours', x), ('theirs', y)):
                print(f'  {who}: {data[max(0, at - 60):at + 100]!r}')
        elif (one.compress_type, one.compress_size, one.date_time, one.extra) != (two.compress_type, two.compress_size, two.date_time, two.extra):
            print(f'{name}: the same, but packed differently: {one!r} {one.extra!r} and {two!r} {two.extra!r}')
    if [x for x in first if x in second] != [x for x in second if x in first]:
        print('The files inside are in a different order')
sys.exit(1)
