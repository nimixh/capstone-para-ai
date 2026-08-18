# Android development build

This prototype uses an Expo development build because its camera, pose inference, and WebRTC paths require custom native modules. Expo Go is not supported.

## Prerequisites

- Android SDK available through `ANDROID_HOME` or `ANDROID_SDK_ROOT`.
- JDK 17. Expo's Android setup guidance uses JDK 17; newer JDKs may start Gradle but fail during native CMake configuration.
- The physical Android device visible in `adb devices -l`.
- Local prototype values copied from `.env.example` to ignored `.env.local`.

## Install dependencies

```bash
npm install
npx expo install --check
```

## Generate native Android files

The `android/` directory is generated and intentionally ignored.

```bash
npm run prebuild:android
```

When app configuration or native dependencies change, regenerate from a clean native project:

```bash
npx expo prebuild --clean --platform android
```

## Build, install, and launch

For an EAS development-client build, link the project once and submit the current source archive:

```bash
npx eas init --account nimish_badgujar --non-interactive
EAS_NO_VCS=1 npx eas build --platform android --profile development
```

`EAS_NO_VCS=1` is only needed while working from an uncommitted recovery worktree. Prefer a normal VCS-backed EAS build once the changes are committed.

After EAS finishes, download the APK artifact and install it over the existing development client:

```bash
adb -s <serial> install -r <development-client.apk>
```

Select the target device if more than one ADB transport is visible:

```bash
npx expo run:android --device
```

If the machine's default Gradle cache is unavailable, point Gradle at a writable cache for all build commands:

```bash
export GRADLE_USER_HOME=/tmp/opencode/gradle-cache
```

Set `JAVA_HOME` to the local JDK 17 installation before invoking Expo or Gradle.

For a previously generated project, Gradle can build without starting Metro:

```bash
./android/gradlew -p android app:assembleDebug
adb -s <serial> install -r android/app/build/outputs/apk/debug/app-debug.apk
adb -s <serial> shell monkey -p com.nimixh.yogacoachprototype 1
```

On a memory-constrained development machine, build only the physical device's ARM64 ABI and serialize native compilation:

```bash
NODE_ENV=development CMAKE_BUILD_PARALLEL_LEVEL=1 \
  ./android/gradlew -p android app:assembleDebug \
  -PreactNativeArchitectures=arm64-v8a \
  -Dorg.gradle.jvmargs="-Xmx1024m -XX:MaxMetaspaceSize=384m" \
  -Dorg.gradle.parallel=false \
  -Dorg.gradle.workers.max=1 \
  -Dkotlin.compiler.execution.strategy=in-process \
  --no-daemon
```

Start Metro for the installed development build:

```bash
npm start -- --localhost --port 8082
adb -s <serial> reverse tcp:8082 tcp:8082
```

The native dashboard embeds the independently runnable Vite session engine. Run both development servers and reverse both ports to a physical device:

```bash
npm start -- --localhost --port 8082
npm run web:dev
adb -s <serial> reverse tcp:8082 tcp:8082
adb -s <serial> reverse tcp:5173 tcp:5173
```

The dashboard defaults to `http://localhost:5173`. Override it with `EXPO_PUBLIC_SESSION_WEB_URL` when the session engine is hosted elsewhere. Browser Azure settings belong in ignored `web/.env.local`; never place `VITE_AZURE_OPENAI_API_KEY` in committed files or EAS plain-text variables.

Use the stable mDNS serial from `adb devices -l` rather than a numeric wireless endpoint, which can change when the device reconnects.

## Logs and checks

```bash
adb -s <serial> logcat ReactNativeJS:V ReactNative:V AndroidRuntime:E '*:S'
npm run typecheck
npm run doctor
```

Never commit `.env.local`, generated Android signing material, or an APK containing the prototype Azure credential.

## Agent tooling

The project includes two complementary agent interfaces:

- Expo MCP supplies current Expo documentation, SDK-compatible dependency installation, EAS build data, and local Metro capabilities. It is configured in `opencode.json` and requires Expo OAuth after restarting OpenCode.
- `agent-device` controls and inspects the physical Android app locally through accessibility, ADB, React Native DevTools, logs, network capture, and performance tools.

The `start` script enables Expo's local MCP provider. Restart Metro after installing or updating `expo-mcp`; Expo MCP local tools are tied to the active development server.

Use `agent-device`'s inspect-act-verify loop rather than guessing coordinates:

```bash
npx agent-device open com.nimixh.yogacoachprototype \
  --platform android \
  --metro-host 127.0.0.1 \
  --metro-port 8082
npx agent-device snapshot -i
npx agent-device press '<element-ref-or-selector>' --settle
npx agent-device wait text '<expected-text>'
npx agent-device close
```

Useful diagnostics:

```bash
npx agent-device screenshot
npx agent-device logs clear --restart
npx agent-device logs path
npx agent-device network dump --include headers
npx agent-device perf metrics --json
npx agent-device react-devtools status
npx agent-device react-devtools start
npx agent-device react-devtools wait --connected
npx agent-device react-devtools get tree --depth 3
npx agent-device react-devtools errors
```

On a physical Android device, reverse both Metro and the React DevTools helper before connecting:

```bash
adb reverse tcp:8082 tcp:8082
adb reverse tcp:8097 tcp:8097
```

The development server binds to IPv6 localhost in the current environment, so check it with `curl http://localhost:8082/status` rather than assuming `127.0.0.1`.

Run `npx agent-device help react-native`, `help debugging`, or `help react-devtools` before an unfamiliar workflow. The installed CLI help is version-matched and is more reliable than remembered command syntax.

The accessibility snapshot is the default source of UI truth. Use screenshots for visual evidence or continuously changing camera screens, and use coordinate taps only when the accessibility tree has no semantic target. Raw camera frames and pose landmarks must not be sent to remote MCP services.

Expo MCP's local Android `find_view` and targeted screenshot tools use the platform XML dump. On the current Samsung device that dump can be killed while the camera preview updates continuously. Use `agent-device snapshot --raw --json` to inspect `testID` values and use `agent-device` for control on this screen; Expo MCP remains useful for Expo/EAS context, dependency guidance, and full-screen screenshots.
