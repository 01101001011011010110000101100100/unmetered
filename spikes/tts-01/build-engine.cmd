@echo off
rem Builds audio.cpp v0.9.8 (423d43fc) with only the tested models, for SPK-01.
rem Needs the VS 2022 Build Tools, CMake and the Vulkan SDK. Not shipped.
rem Usage: build-engine.cmd <audio.cpp source folder with a short path>
setlocal
if "%~1"=="" echo Give the audio.cpp source folder. & exit /b 1
call "%ProgramFiles(x86)%\Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat" >nul || exit /b 1
set "PATH=%ProgramFiles%\CMake\bin;%VSINSTALLDIR%Common7\IDE\CommonExtensions\Microsoft\CMake\Ninja;%PATH%"
if not defined VULKAN_SDK for /f "tokens=2,*" %%a in ('reg query "HKLM\SYSTEM\CurrentControlSet\Control\Session Manager\Environment" /v VULKAN_SDK') do set "VULKAN_SDK=%%b"
set "PATH=%VULKAN_SDK%\Bin;%PATH%"
rem eSpeak is GPL: for this local test only, never for the app.
cmake -S "%~1" -B "%~1\build\vk" -G Ninja -DCMAKE_BUILD_TYPE=Release -DCMAKE_C_COMPILER=cl -DCMAKE_CXX_COMPILER=cl -DENGINE_ENABLE_VULKAN=ON -DENGINE_ENABLE_CUDA=OFF -DENGINE_ENABLE_NATIVE_CPU=OFF -DGGML_NATIVE=OFF -DGGML_AVX=ON -DGGML_AVX2=ON -DGGML_FMA=ON -DGGML_F16C=ON -DGGML_BMI2=ON -DAUDIOCPP_DEPLOYMENT_BUILD=ON -DAUDIOCPP_STATIC_ESPEAK=ON -DAUDIOCPP_MODEL_SET=custom -DAUDIOCPP_MODELS=qwen3_tts,kokoro_tts,chatterbox,chatterbox_turbo || exit /b 1
cmake --build "%~1\build\vk" --target audiocpp_cli -j 10 || exit /b 1
