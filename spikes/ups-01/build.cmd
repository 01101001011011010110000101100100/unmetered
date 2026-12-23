@echo off
rem Builds ncnn (first argument "ncnn") or the test engine (no argument).
setlocal
set "WORK=%USERPROFILE%\.unmetered-engine\upscaler"
set "VSWHERE=%ProgramFiles(x86)%\Microsoft Visual Studio\Installer\vswhere.exe"
for /f "usebackq delims=" %%i in (`"%VSWHERE%" -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath`) do set "VS=%%i"
call "%VS%\VC\Auxiliary\Build\vcvars64.bat" >nul || exit /b 1
set "PATH=%VS%\Common7\IDE\CommonExtensions\Microsoft\CMake\Ninja;%PATH%"
if not defined UNMETERED_JOBS set "UNMETERED_JOBS=8"
if not "%1"=="ncnn" goto engine
cmake -S "%WORK%\ncnn-src" -B "%WORK%\ncnn-build" -G Ninja -DCMAKE_BUILD_TYPE=Release ^
 -DCMAKE_C_COMPILER=cl -DCMAKE_CXX_COMPILER=cl -DCMAKE_INSTALL_PREFIX="%WORK%\ncnn" ^
 -DNCNN_VULKAN=ON -DNCNN_AVX512=OFF -DNCNN_INT8=OFF -DNCNN_BF16=OFF -DNCNN_WEIGHT_QUANT=OFF ^
 -DNCNN_BUILD_TOOLS=OFF -DNCNN_BUILD_EXAMPLES=OFF -DNCNN_BUILD_BENCHMARK=OFF -DNCNN_BUILD_TESTS=OFF || exit /b 1
cmake --build "%WORK%\ncnn-build" --target install -j %UNMETERED_JOBS% || exit /b 1
exit /b 0
:engine
cmake -S "%~dp0engine" -B "%WORK%\engine-build" -G Ninja -DCMAKE_BUILD_TYPE=Release ^
 -DCMAKE_CXX_COMPILER=cl -Dncnn_DIR="%WORK%\ncnn\lib\cmake\ncnn" || exit /b 1
cmake --build "%WORK%\engine-build" || exit /b 1
