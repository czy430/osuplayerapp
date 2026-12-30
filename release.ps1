param([string]$Tools,[string]$Platform)
$ErrorActionPreference='Stop'
Set-Location $PSScriptRoot
. "$PSScriptRoot/keys.ps1"
$bundletool='.sdk/bundletool-1.18.3.jar'
if((Get-FileHash $bundletool).Hash -ne 'a099cfa1543f55593bc2ed16a70a7c67fe54b1747bb7301f37fdfd6d91028e29'){throw 'Check bundletool version and SHA-256'}
function Invoke-ReleaseStep($exe) {
    & $exe @args
    if($LASTEXITCODE){throw "$exe failed"}
}
New-Item -ItemType Directory -Force release | Out-Null
Invoke-ReleaseStep "$Tools/aapt2.exe" link --proto-format -I $Platform --manifest AndroidManifest.xml -o build/proto.zip build/res.zip
Invoke-ReleaseStep python -B package_module.py
Invoke-ReleaseStep java -jar $bundletool build-bundle --modules=build/module.zip --output=build/unsigned.aab --overwrite
$apk='release/osu-player-release.apk'
$aab='release/osu-player-play.aab'
$signer="$Tools/lib/apksigner.jar"
Invoke-KeyTask release {
    param($store,$id)
    Invoke-ReleaseStep java -jar $signer sign --ks $store --ks-key-alias $id --ks-pass env:OSUPLAYER_KEYPASS --v4-signing-enabled false --out $apk build/aligned.apk
    Invoke-ReleaseStep keytool -exportcert -rfc -alias $id -keystore $store '-storepass:env' OSUPLAYER_KEYPASS -file release/release.pem
}
Invoke-KeyTask upload {
    param($store,$id)
    Invoke-ReleaseStep jarsigner -keystore $store '-storepass:env' OSUPLAYER_KEYPASS -sigalg SHA256withRSA -digestalg SHA-256 -signedjar $aab build/unsigned.aab $id
    Invoke-ReleaseStep keytool -exportcert -rfc -alias $id -keystore $store '-storepass:env' OSUPLAYER_KEYPASS -file release/upload.pem
}
Invoke-ReleaseStep java -jar $signer verify --verbose --print-certs $apk
Invoke-KeyTask upload {
    param($store,$id)
    Invoke-ReleaseStep jarsigner -verify -strict -keystore $store '-storepass:env' OSUPLAYER_KEYPASS $aab $id
}
Invoke-ReleaseStep java -jar $bundletool validate "--bundle=$aab"
$report=foreach($id in 'release','upload'){
    $cert=[System.Security.Cryptography.X509Certificates.X509Certificate2]::CreateFromPem((Get-Content "release/$id.pem" -Raw))
    "$id certificate SHA-256   "+[BitConverter]::ToString($cert.GetCertHash('SHA256')).Replace('-',':')
    "$id certificate SHA-1     "+[BitConverter]::ToString($cert.GetCertHash()).Replace('-',':')
    $cert.Dispose()
}
$report | Set-Content release/fingerprints.txt -Encoding ascii
Get-FileHash $apk,$aab | ForEach-Object { $_.Hash+'  '+(Split-Path $_.Path -Leaf) } | Set-Content release/SHA256SUMS.txt -Encoding ascii
