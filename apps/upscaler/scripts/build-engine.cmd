@echo off
rem Builds the image engine into src-tauri\binaries. One program for graphics
rem cards and for the processor. Needs Git, Rust, the Visual Studio C++ Build
rem Tools and CMake. Set UNMETERED_JOBS to use fewer cores. With "test" it runs
rem the tests of the engine instead.
setlocal
set "VERSION=20261020"
set "COMMIT=7e36d25c"
set "VSWHERE=%ProgramFiles(x86)%\Microsoft Visual Studio\Installer\vswhere.exe"
for /f "usebackq delims=" %%i in (`"%VSWHERE%" -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath`) do set "VS=%%i"
if not defined VS echo The Visual Studio C++ Build Tools were not found. & exit /b 1
call "%VS%\VC\Auxiliary\Build\vcvars64.bat" >nul || exit /b 1
set "PATH=%USERPROFILE%\.cargo\bin;%ProgramFiles%\CMake\bin;%VS%\Common7\IDE\CommonExtensions\Microsoft\CMake\Ninja;%PATH%"
if not defined UNMETERED_JOBS set "UNMETERED_JOBS=%NUMBER_OF_PROCESSORS%"

if not defined UNMETERED_ENGINE_TARGET set "UNMETERED_ENGINE_TARGET=%USERPROFILE%\.unmetered-engine"
set "WORK=%UNMETERED_ENGINE_TARGET%\upscaler"
set "SOURCE=%WORK%\ncnn-src"
if exist "%SOURCE%" goto check
git -c core.longpaths=true clone --quiet --depth 1 --branch %VERSION% https://github.com/Tencent/ncnn.git "%SOURCE%" || exit /b 1
git -C "%SOURCE%" -c core.longpaths=true submodule --quiet update --init --depth 1 glslang || exit /b 1
:check
set "FOUND="
for /f %%i in ('git -C "%SOURCE%" rev-parse --short^=8 HEAD') do set "FOUND=%%i"
if not "%FOUND%"=="%COMMIT%" echo %SOURCE% is not ncnn %VERSION%. Delete it and try again. & exit /b 1

rem ncnn picks the fastest instructions of the processor while it runs, and
rem finds Vulkan by itself, so the program also starts on PCs without either.
rem The C++ runtime is included. OpenMP exists only as a separate file.
cmake -S "%SOURCE%" -B "%WORK%\lib" -G Ninja -DCMAKE_BUILD_TYPE=Release ^
 -DCMAKE_C_COMPILER=cl -DCMAKE_CXX_COMPILER=cl -DCMAKE_INSTALL_PREFIX="%WORK%\ncnn-static" ^
 -DCMAKE_POLICY_DEFAULT_CMP0091=NEW -DCMAKE_MSVC_RUNTIME_LIBRARY=MultiThreaded ^
 -DNCNN_VULKAN=ON -DNCNN_RUNTIME_CPU=ON -DNCNN_AVX512=OFF -DNCNN_INT8=OFF -DNCNN_BF16=OFF -DNCNN_WEIGHT_QUANT=OFF ^
 -DNCNN_BUILD_TOOLS=OFF -DNCNN_BUILD_EXAMPLES=OFF -DNCNN_BUILD_BENCHMARK=OFF -DNCNN_BUILD_TESTS=OFF || exit /b 1
cmake --build "%WORK%\lib" --target install -j %UNMETERED_JOBS% || exit /b 1
if "%1"=="lib" exit /b 0

set "OUT=%~dp0..\src-tauri\binaries"
if not exist "%OUT%" mkdir "%OUT%"
for /d %%i in ("%VCToolsRedistDir%x64\Microsoft.VC*.OpenMP") do copy /y "%%i\vcomp140.dll" "%OUT%\" >nul
if not exist "%OUT%\vcomp140.dll" echo The OpenMP runtime was not found. & exit /b 1

set "UNMETERED_NCNN=%WORK%\ncnn-static"
set RUSTFLAGS=-C target-feature=+crt-static
if "%1"=="test" goto test
cargo build --release --locked --manifest-path "%~dp0..\..\..\crates\upscale-engine\Cargo.toml" --target-dir "%WORK%\app" || exit /b 1
copy /y "%WORK%\app\release\upscale-engine.exe" "%OUT%\upscale-engine-x86_64-pc-windows-msvc.exe" >nul || exit /b 1
echo Built the engine in %OUT%
exit /b 0

:test
cargo test --locked --manifest-path "%~dp0..\..\..\crates\upscale-engine\Cargo.toml" --target-dir "%WORK%\app" || exit /b 1
