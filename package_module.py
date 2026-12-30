"""Build the bundletool base module from aapt2 protobuf resources and the APK payload."""
from zipfile import ZipFile, ZIP_DEFLATED
with ZipFile('build/proto.zip') as res, ZipFile('build/aligned.apk') as apk, ZipFile('build/module.zip', 'w', ZIP_DEFLATED) as out:
    for name in res.namelist():
        target = 'manifest/AndroidManifest.xml' if name == 'AndroidManifest.xml' else name
        out.writestr(target, res.read(name))
    out.writestr('dex/classes.dex', apk.read('classes.dex'))
    for name in apk.namelist():
        if name.startswith('assets/'):
            out.writestr(name, apk.read(name))
