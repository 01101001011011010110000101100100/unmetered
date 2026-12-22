@echo off
rem Builds the speech engine into src-tauri\binaries. One program for graphics
rem cards and for the processor. Needs Git, the Visual Studio C++ Build Tools,
rem CMake and the Vulkan SDK. Set UNMETERED_JOBS to use fewer cores.
setlocal
set "VERSION=v0.9.8"
set "COMMIT=423d43fc"
set "VSWHERE=%ProgramFiles(x86)%\Microsoft Visual Studio\Installer\vswhere.exe"
for /f "usebackq delims=" %%i in (`"%VSWHERE%" -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath`) do set "VS=%%i"
if not defined VS echo The Visual Studio C++ Build Tools were not found. & exit /b 1
call "%VS%\VC\Auxiliary\Build\vcvars64.bat" >nul || exit /b 1
if not defined VULKAN_SDK for /f "tokens=2,*" %%a in ('reg query "HKLM\SYSTEM\CurrentControlSet\Control\Session Manager\Environment" /v VULKAN_SDK 2^>nul') do set "VULKAN_SDK=%%b"
if not defined VULKAN_SDK echo The Vulkan SDK was not found. & exit /b 1
set "PATH=%VULKAN_SDK%\Bin;%USERPROFILE%\.cargo\bin;%ProgramFiles%\CMake\bin;%VS%\Common7\IDE\CommonExtensions\Microsoft\CMake\Ninja;%PATH%"
if not defined UNMETERED_JOBS set "UNMETERED_JOBS=%NUMBER_OF_PROCESSORS%"

rem The Vulkan shader build breaks above 260 characters, so use a short folder.
if not defined UNMETERED_ENGINE_TARGET set "UNMETERED_ENGINE_TARGET=%USERPROFILE%\.unmetered-engine"
set "WORK=%UNMETERED_ENGINE_TARGET%\voice"
set "SOURCE=%WORK%\src"
if not defined UNMETERED_AUDIO_CPP set "UNMETERED_AUDIO_CPP=https://github.com/0xShug0/audio.cpp.git"
if not exist "%SOURCE%" git -c core.longpaths=true clone --quiet --depth 1 --branch %VERSION% "%UNMETERED_AUDIO_CPP%" "%SOURCE%" || exit /b 1
set "FOUND="
for /f %%i in ('git -C "%SOURCE%" rev-parse --short^=8 HEAD') do set "FOUND=%%i"
if not "%FOUND%"=="%COMMIT%" echo %SOURCE% is not audio.cpp %VERSION%. Delete it and try again. & exit /b 1

rem AUDIOCPP_STATIC_ESPEAK stays off: eSpeak NG is GPL-3.0. The app turns text
rem into sounds itself (crates\pronounce).
rem The processor flags must not depend on this PC; the engine checks for them.
rem The C++ runtime is included, so users need no separate download. OpenMP
rem would need one, and ggml has its own threads.
cmake -S "%SOURCE%" -B "%WORK%\lib" -G Ninja -DCMAKE_BUILD_TYPE=Release ^
 -DCMAKE_C_COMPILER=cl -DCMAKE_CXX_COMPILER=cl ^
 -DCMAKE_POLICY_DEFAULT_CMP0091=NEW -DCMAKE_MSVC_RUNTIME_LIBRARY=MultiThreaded ^
 -DENGINE_ENABLE_VULKAN=ON -DENGINE_ENABLE_CUDA=OFF -DENGINE_ENABLE_OPENMP=OFF -DGGML_OPENMP=OFF ^
 -DENGINE_ENABLE_NATIVE_CPU=OFF -DGGML_NATIVE=OFF -DGGML_AVX=ON -DGGML_AVX2=ON -DGGML_FMA=ON -DGGML_F16C=ON -DGGML_BMI2=ON ^
 -DAUDIOCPP_VERSION=%VERSION% -DAUDIOCPP_DEPLOYMENT_BUILD=ON -DAUDIOCPP_STATIC_ESPEAK=OFF ^
 -DAUDIOCPP_BUILD_C_API=ON -DAUDIOCPP_BUILD_C_API_STATIC=ON ^
 -DAUDIOCPP_MODEL_SET=custom -DAUDIOCPP_MODELS=kokoro_tts,qwen3_tts,chatterbox,chatterbox_turbo || exit /b 1
cmake --build "%WORK%\lib" --target audiocpp_static -j %UNMETERED_JOBS% || exit /b 1
if "%1"=="lib" exit /b 0

set "OUT=%~dp0..\src-tauri\binaries"
if not exist "%OUT%" mkdir "%OUT%"
set "UNMETERED_AUDIO_CPP_LIB=%WORK%\lib"
set RUSTFLAGS=-C target-feature=+crt-static
cargo build --release --locked --manifest-path "%~dp0..\..\..\crates\voice-engine\Cargo.toml" --target-dir "%WORK%\app" || exit /b 1
copy /y "%WORK%\app\release\voice-engine.exe" "%OUT%\voice-engine-x86_64-pc-windows-msvc.exe" >nul || exit /b 1
echo Built the engine in %OUT%
