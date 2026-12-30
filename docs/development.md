# Android 开发指南

## 构建与验证

项目使用原生 Java、MediaPlayer、MediaSession、前台媒体服务和本地 WebView。APK 内置界面脚本，媒体请求经 Java HTTPS 客户端发送。工具链使用 JDK 21 和 Android 36。将 JDK 的 bin 放入 PATH，设置 ANDROID_HOME 指向安装了 platforms/android-36 和 build-tools/35.0.0 的 SDK，或使用本地 .sdk 目录中的 platform36/android-36 与 android-15。构建默认使用 assets/web 内的脚本。需要同步桌面渲染器时，运行 ./build.ps1 -DesktopRoot ../osuplayer，并检查三个脚本的差异。

在 PowerShell 运行 `./build.ps1` 编译并校验 APK。本地 debug.jks 使用标准 Android 调试密码，仅限测试。保留此文件以便后续覆盖安装。正式分发使用 -Release 构建。

- `python -B check_protocol.py` 需要同级 osuplayer 或 osu!player 桌面仓库及其 Python 依赖。使用隔离的临时电脑服务和 JDK，验证 Java 客户端的证书核对、配对、重连和音频随机读取。
- `python -B check_ui.py` 需要 aiohttp。添加 --release 可检查正式 APK。使用本机 Edge 无头模式和模拟 Android 接口，检查横竖屏布局、曲库搜索、Cinema 和 Auto。
- 真机回归请验证锁屏前后连续播放、媒体通知切歌及拖动、断网后恢复、撤销设备、同一曲目 Cinema 进度保持、各类视频解码及 Auto 音画同步。

## MuMu 直连测试

运行 `./build.ps1 -EmulatorTest` 生成 `build/et-test.apk`，包名 `dev.osuplayer.mobile.ettest`，与正式测试版隔离。普通构建完成后再运行 `check_ui.py` 核对主 APK。电脑只绑定当前 EasyTier 网卡的 IPv4。用模拟器直接填写这一地址和指定端口，不需要 ADB 转发。若模拟器使用宿主机 NAT，流量可能在宿主机内回送，仍需用另一台设备测试跨节点网络质量。

## Android 发行与备份

本地包名为 dev.osuplayer.mobile。使用 PowerShell 7、JDK 21、Python、Android 36 SDK 和 Build Tools 35。项目 .sdk 下的 platform36/android-36 与 android-15 分别提供平台和工具。使用官方 bundletool 1.18.3，保存为 .sdk/bundletool-1.18.3.jar。构建脚本会核对 SHA-256。

- 运行 `./build.ps1` 生成使用原有 debug.jks 的 build/debug/osu-player.apk，专供已有测试安装保留数据升级。请勿用此文件上架。
- 运行 `./build.ps1 -Release` 生成 release/osu-player-release.apk 和 release/osu-player-play.aab。两个包分别使用本地发行密钥和 Play 上传密钥。release.pem、upload.pem 是相应的公开证书。fingerprints.txt 列出证书指纹，SHA256SUMS.txt 列出发行文件摘要。
- 现有密钥位于当前 Windows 用户的 LocalAppData/osu-player-signing。release.p12 和 upload.p12 的独立随机口令分别保存在同名 .dpapi 文件中，仅供该 Windows 用户解密。请勿把私钥、密码文件或备份放入 Git、发布包或发给他人。已有密钥时不要重新初始化。
- 尽快在本机终端运行 `./keys.ps1 -BackupDirectory 'E:\签名备份'`。把路径换成可信离线介质中已存在的空目录。按 keytool 提示给两份导出文件分别设置新强口令，妥善记录。仅复制 .dpapi 文件不能保证换机恢复。备份中的别名分别为 release、upload。
- Google Play 首次发布前决定应用签名密钥。若要兼容同包名的独立发行 APK，按 Play Console 指引使用其 PEPK 工具导入自己的发行密钥，可使用上面的发行密钥备份和别名 release。选择 Google 生成签名密钥时，最终安装证书以控制台显示为准，与本地发行 APK 不同。上传证书用于核对提交者。两者均与历史调试 APK 不同，不能直接覆盖原调试安装。
- Android 开发者实名和包名注册在 Google 官方控制台完成。若收到指定验证片段，按当时控制台的文件名和内容单独生成验证包。常规 APK 不包含任何验证片段。本工程不会自动提交或上传任何密钥。

[Play Console 开发者验证](https://developer.android.com/developer-verification/guides/google-play-console) · [Play App Signing](https://developer.android.com/studio/publish/app-signing) · [bundletool](https://github.com/google/bundletool/releases/tag/1.18.3)
