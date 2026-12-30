param([switch]$EmulatorTest,[switch]$Release,[string]$DesktopRoot)
$ErrorActionPreference='Stop'
$manifest='AndroidManifest.xml'
$output='build/debug/osu-player.apk'
Set-Location $PSScriptRoot
$tools='.sdk\android-15'
$platform='.sdk\android-35\android.jar'
$api36=Get-ChildItem .sdk/platform36 -Recurse -Filter android.jar -ErrorAction SilentlyContinue | Select-Object -First 1
if($api36){$platform=$api36.FullName}
if ($env:ANDROID_HOME) {
 $tools=Join-Path $env:ANDROID_HOME 'build-tools\35.0.0'
 $platform=Join-Path $env:ANDROID_HOME 'platforms\android-36\android.jar'
}
function Invoke-BuildStep($exe) {
 & $exe @args
 if($LASTEXITCODE -ne 0){throw "$exe failed"}
}
New-Item -ItemType Directory -Force build,build\debug,build\classes,assets\web | Out-Null
if($EmulatorTest){
 $manifest='build/test.xml'
 $output='build/et-test.apk'
 (Get-Content AndroidManifest.xml -Raw).Replace('package="dev.osuplayer.mobile"','package="dev.osuplayer.mobile.ettest"').Replace('android:name=".','android:name="dev.osuplayer.mobile.').Replace('android:label="osu!player"','android:label="osu!player TEST"') | Set-Content $manifest -Encoding utf8
}
if($DesktopRoot){
 foreach($script in 'auto-mods.js','auto-render.js','storyboard.js'){
  Copy-Item -LiteralPath (Join-Path $DesktopRoot "web/$script") -Destination assets/web
 }
}
Invoke-BuildStep "$tools\aapt2.exe" compile --dir res -o build\res.zip
Invoke-BuildStep "$tools\aapt2.exe" link -I $platform --manifest $manifest -o build\base.apk build\res.zip
# Avoid packaging classes left behind by renamed or deleted sources.
Get-ChildItem -LiteralPath build/classes -File -Recurse -Filter '*.class' | Remove-Item
$files=(Get-ChildItem src\*.java).FullName
Invoke-BuildStep javac -encoding UTF-8 --release 8 -classpath $platform -d build\classes @files
Invoke-BuildStep jar cf build\code.jar -C build\classes .
Invoke-BuildStep java -cp "$tools\lib\d8.jar" com.android.tools.r8.D8 --min-api 28 --lib $platform --output build build\code.jar
Invoke-BuildStep jar uf build\base.apk -C build classes.dex assets/index.html assets/mobile.js assets/mobile.css assets/web/auto-mods.js assets/web/auto-render.js assets/web/storyboard.js
Invoke-BuildStep "$tools\zipalign.exe" -f 4 build\base.apk build\aligned.apk
if($Release){
 if($EmulatorTest){throw 'Release cannot use test package'}
 & "$PSScriptRoot/release.ps1" -Tools $tools -Platform $platform
 return
}
if(!(Test-Path debug.jks)){
 Invoke-BuildStep keytool -genkeypair -keystore debug.jks -alias androiddebugkey -storepass android -keypass android -dname 'CN=Android Debug' -keyalg RSA -keysize 2048 -validity 10000
}
Invoke-BuildStep java -jar "$tools\lib\apksigner.jar" sign --ks debug.jks --ks-pass pass:android --out $output build\aligned.apk
Invoke-BuildStep java -jar "$tools\lib\apksigner.jar" verify --verbose $output
