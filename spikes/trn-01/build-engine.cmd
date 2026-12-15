@echo off
rem Builds the CPU and Vulkan engines. Requires VS 2022 Build Tools, CMake, LLVM and the Vulkan SDK.
setlocal
call "%ProgramFiles(x86)%\Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat" >nul || exit /b 1
set "PATH=%USERPROFILE%\.cargo\bin;%ProgramFiles%\CMake\bin;%PATH%"
rem MSBuild cannot resolve the Windows SDK on some PCs; Ninja uses the vcvars paths.
set "PATH=%VSINSTALLDIR%Common7\IDE\CommonExtensions\Microsoft\CMake\Ninja;%PATH%"
set CMAKE_GENERATOR=Ninja
set "LIBCLANG_PATH=%ProgramFiles%\LLVM\bin"
if not defined VULKAN_SDK for /f "tokens=2,*" %%a in ('reg query "HKLM\SYSTEM\CurrentControlSet\Control\Session Manager\Environment" /v VULKAN_SDK') do set "VULKAN_SDK=%%b"
rem A shipped binary must not depend on the build PC's exact CPU features.
set GGML_NATIVE=OFF
set GGML_AVX=ON
set GGML_AVX2=ON
set GGML_FMA=ON
set GGML_F16C=ON
set GGML_BMI2=ON
rem The nested Vulkan shader build exceeds the 260-character path limit inside the repo.
set "OUT=%USERPROFILE%\.trn01"
cd /d "%~dp0"
cargo build --release -p trn01-engine --target-dir "%OUT%\cpu" || exit /b 1
cargo build --release -p trn01-engine --features vulkan --target-dir "%OUT%\vk" || exit /b 1
