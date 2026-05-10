# RoomSplat Capture for iOS

Native Swift capture app for RoomSplat.

## Run on iPhone

```sh
cd /Users/parlessgolf/Documents/AutoVR/ios-capture
xcodegen generate
open RoomSplatCapture.xcodeproj
```

In Xcode, select your iPhone, confirm Signing & Capabilities uses the Hilo LLC team, then press Run.

The app scans the same RoomSplat desktop QR code, records a short video scan, and uploads it to `/api/scans`.
