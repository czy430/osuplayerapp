param([switch]$Initialize,[string]$BackupDirectory)
$ErrorActionPreference='Stop'
$vault=Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'osu-player-signing'
$scope=[System.Security.Cryptography.DataProtectionScope]::CurrentUser
function Invoke-KeyTask([string]$Name,[scriptblock]$Task){
    $store=Join-Path $vault "$Name.p12"
    $protected=Join-Path $vault "$Name.dpapi"
    if(Test-Path Env:OSUPLAYER_KEYPASS){throw 'OSUPLAYER_KEYPASS is reserved'}
    try {
        if($Initialize){
            if((Test-Path $store) -or (Test-Path $protected)){throw "Existing signing material: $Name"}
            $bytes=[byte[]]::new(36)
            [System.Security.Cryptography.RandomNumberGenerator]::Fill($bytes)
            $env:OSUPLAYER_KEYPASS=[Convert]::ToBase64String($bytes)
            $sealed=[System.Security.Cryptography.ProtectedData]::Protect($bytes,$null,$scope)
            [IO.File]::WriteAllBytes($protected,$sealed)
            & keytool -genkeypair -keystore $store -storetype PKCS12 -alias $Name -storepass:env OSUPLAYER_KEYPASS -keyalg RSA -keysize 4096 -sigalg SHA256withRSA -validity 15000 -dname "CN=osu!player $Name"
            if($LASTEXITCODE){throw "Key creation failed: $Name"}
        }else{
            $sealed=[IO.File]::ReadAllBytes($protected)
            $bytes=[System.Security.Cryptography.ProtectedData]::Unprotect($sealed,$null,$scope)
            $env:OSUPLAYER_KEYPASS=[Convert]::ToBase64String($bytes)
        }
        & $Task $store $Name
    }finally{
        Remove-Item Env:OSUPLAYER_KEYPASS -ErrorAction SilentlyContinue
        if($bytes){[Array]::Clear($bytes,0,$bytes.Length)}
    }
}
if($Initialize){
    New-Item -Path $vault -ItemType Directory -Force | Out-Null
    foreach($id in 'release','upload'){Invoke-KeyTask $id { }}
    Write-Output "Created two protected signing keys under $vault"
}
if($BackupDirectory){
    $destination=(Resolve-Path -LiteralPath $BackupDirectory).Path
    foreach($id in 'release','upload'){
        Invoke-KeyTask $id {
            param($store,$alias)
            $backup=Join-Path $destination "$alias-backup.p12"
            if(Test-Path $backup){throw "Backup already exists: $backup"}
            & keytool -importkeystore -srckeystore $store -srcstoretype PKCS12 -srcstorepass:env OSUPLAYER_KEYPASS -srcalias $alias -destkeystore $backup -deststoretype PKCS12
            if($LASTEXITCODE){throw "Backup failed: $alias"}
        }
    }
}
