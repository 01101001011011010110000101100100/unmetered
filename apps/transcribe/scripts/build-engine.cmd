@echo off
rem Builds the two speech engines into src-tauri\binaries.
rem Needs the Visual Studio C++ Build Tools, CMake, LLVM and the Vulkan SDK.
setlocal
set "VSWHERE=%ProgramFiles(x86)%\Microsoft Visual Studio\Installer\vswhere.exe"
for /f "usebackq delims=" %%i in (`"%VSWHERE%" -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath`) do set "VS=%%i"
if not defined VS echo The Visual Studio C++ Build Tools were not found. & exit /b 1
call "%VS%\VC\Auxiliary\Build\vcvars64.bat" >nul || exit /b 1
set "PATH=%USERPROFILE%\.cargo\bin;%ProgramFiles%\CMake\bin;%VS%\Common7\IDE\CommonExtensions\Microsoft\CMake\Ninja;%PATH%"
rem MSBuild cannot find the Windows SDK on some PCs; Ninja uses the paths from vcvars.
set CMAKE_GENERATOR=Ninja
if not defined LIBCLANG_PATH set "LIBCLANG_PATH=%ProgramFiles%\LLVM\bin"
if not defined VULKAN_SDK for /f "tokens=2,*" %%a in ('reg query "HKLM\SYSTEM\CurrentControlSet\Control\Session Manager\Environment" /v VULKAN_SDK 2^>nul') do set "VULKAN_SDK=%%b"
if not defined VULKAN_SDK echo The Vulkan SDK was not found. & exit /b 1

rem The result must not depend on this PC's processor. The engine checks for
rem these features before it uses them.
set GGML_NATIVE=OFF
set GGML_AVX=ON
set GGML_AVX2=ON
set GGML_FMA=ON
set GGML_F16C=ON
set GGML_BMI2=ON
rem Include the C++ runtime, so users need no separate download.
set CMAKE_POLICY_DEFAULT_CMP0091=NEW
set CMAKE_MSVC_RUNTIME_LIBRARY=MultiThreaded
set RUSTFLAGS=-C target-feature=+crt-static

rem The Vulkan shader build breaks above 260 characters, so use a short folder.
if not defined UNMETERED_ENGINE_TARGET set "UNMETERED_ENGINE_TARGET=%USERPROFILE%\.unmetered-engine"
set "MANIFEST=%~dp0..\..\..\crates\transcribe-engine\Cargo.toml"
set "OUT=%~dp0..\src-tauri\binaries"
if not exist "%OUT%" mkdir "%OUT%"

cargo build --release --locked --manifest-path "%MANIFEST%" --target-dir "%UNMETERED_ENGINE_TARGET%\cpu" || exit /b 1
copy /y "%UNMETERED_ENGINE_TARGET%\cpu\release\transcribe-engine.exe" "%OUT%\transcribe-engine-cpu-x86_64-pc-windows-msvc.exe" >nul || exit /b 1
cargo build --release --locked --features vulkan --manifest-path "%MANIFEST%" --target-dir "%UNMETERED_ENGINE_TARGET%\vk" || exit /b 1
copy /y "%UNMETERED_ENGINE_TARGET%\vk\release\transcribe-engine.exe" "%OUT%\transcribe-engine-vulkan-x86_64-pc-windows-msvc.exe" >nul || exit /b 1
echo Built both engines in %OUT%
