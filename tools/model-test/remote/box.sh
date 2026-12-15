#!/usr/bin/env bash
# The SimpliJutsu recipes on a rented card (image nvidia/cuda:12.8.1-devel-ubuntu22.04): ComfyUI v0.46.2 (the app's
# version), the winning recipes' models from Hugging Face into /work/models, ComfyUI on 127.0.0.1:8188 with inputs in
# /work/in and outputs in /work/out. Resumable: every step checks what is already there.
#   bash box.sh
set -uo pipefail
W=/work
M=$W/models
mkdir -p $M/diffusion_models $M/text_encoders $M/vae $M/loras $M/checkpoints $M/geometry_estimation $W/in $W/out $W/logs
exec > >(tee -a $W/logs/box.log) 2>&1
echo "== start $(date -u +%FT%TZ)"
nvidia-smi --query-gpu=name,memory.total,driver_version --format=csv,noheader
free -g | head -2; nproc

export DEBIAN_FRONTEND=noninteractive
need=""; for c in git ffmpeg curl python3; do command -v $c >/dev/null || need=1; done
python3 -m venv --help >/dev/null 2>&1 || need=1
if [ -n "$need" ]; then
  while fuser /var/lib/dpkg/lock-frontend >/dev/null 2>&1; do sleep 2; done
  apt-get update -qq; apt-get install -y -qq git ffmpeg curl python3 python3-venv python3-pip psmisc >/dev/null
fi

# Models, in parallel with the ComfyUI install.
dl() { # <folder> <file> <url>
  [ -s "$M/$1/$2" ] && return 0
  curl -sSL --fail --retry 20 --retry-delay 5 -C - -o "$M/$1/$2.part" "$3" && mv "$M/$1/$2.part" "$M/$1/$2" && echo "got $2"
}
H=https://huggingface.co
(
  dl diffusion_models minimax_h3_ref2va_pruned_int8_convrot.safetensors $H/Comfy-Org/MiniMax-H3/resolve/main/diffusion_models/minimax_h3_ref2va_pruned_int8_convrot.safetensors &
  dl text_encoders qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors $H/Comfy-Org/MiniMax-H3/resolve/main/text_encoders/qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors &
  dl vae minimax_h3_video_vae_int8_convrot.safetensors $H/Comfy-Org/MiniMax-H3/resolve/main/vae/minimax_h3_video_vae_int8_convrot.safetensors &
  dl vae minimax_h3_audio_vae_fp32.safetensors $H/Comfy-Org/MiniMax-H3/resolve/main/vae/minimax_h3_audio_vae_fp32.safetensors &
  dl loras minimax_h3_ref2v_turbo_4step_v0.1_comfyui_bf16.safetensors $H/Comfy-Org/MiniMax-H3/resolve/main/loras/minimax_h3_ref2v_turbo_4step_v0.1_comfyui_bf16.safetensors &
  dl loras h3_character_swap_pro4500_1000.safetensors $H/akatz-ai/MiniMax-H3-Character-Swap-LoRA/resolve/main/h3_character_swap_pro4500_1000.safetensors &
  wait
  dl checkpoints ltx-2.3-22b-distilled-fp8.safetensors $H/Lightricks/LTX-2.3-fp8/resolve/main/ltx-2.3-22b-distilled-fp8.safetensors &
  dl text_encoders gemma_3_12B_it_fp4_mixed.safetensors $H/Comfy-Org/ltx-2/resolve/main/split_files/text_encoders/gemma_3_12B_it_fp4_mixed.safetensors &
  dl loras ltx-2.3-22b-ic-lora-union-control-ref0.5.safetensors $H/Lightricks/LTX-2.3-22b-IC-LoRA-Union-Control/resolve/main/ltx-2.3-22b-ic-lora-union-control-ref0.5.safetensors &
  dl geometry_estimation moge_2_vitl_normal_fp16.safetensors $H/Comfy-Org/MoGe/resolve/main/geometry_estimation/moge_2_vitl_normal_fp16.safetensors &
  dl diffusion_models qwen_image_2.1_int8_convrot.safetensors $H/Comfy-Org/Qwen-Image-2.1/resolve/main/diffusion_models/qwen_image_2.1_int8_convrot.safetensors &
  dl text_encoders qwen3vl_8b_int8_convrot.safetensors $H/Comfy-Org/Qwen-Image-2.1/resolve/main/text_encoders/qwen3vl_8b_int8_convrot.safetensors &
  dl vae qwen_image_2.1_vae_bf16.safetensors $H/Comfy-Org/Qwen-Image-2.1/resolve/main/vae/qwen_image_2.1_vae_bf16.safetensors &
  wait
  echo "MODELS DONE $(date +%T)"
) > $W/logs/models.log 2>&1 &
MODELS_PID=$!

cd $W
[ -d ComfyUI ] || git clone -q --branch v0.46.2 --depth 1 https://github.com/Comfy-Org/ComfyUI.git ComfyUI
[ -x cvenv/bin/python ] || python3 -m venv cvenv
P=$W/cvenv/bin/python
$P -c "import torch" 2>/dev/null || $P -m pip install -q torch torchvision torchaudio --index-url https://download.pytorch.org/whl/cu128
$P -m pip install -q -r ComfyUI/requirements.txt
cat > ComfyUI/extra_model_paths.yaml <<'EOF'
simplijutsu:
  base_path: /work/models
  diffusion_models: diffusion_models
  unet: diffusion_models
  text_encoders: text_encoders
  clip: text_encoders
  vae: vae
  loras: loras
  checkpoints: checkpoints
  geometry_estimation: geometry_estimation
EOF
echo "== comfy installed $(date +%T)"
# Wait for the downloads only: a bare `wait` also waits for the tee behind `exec >`, which never ends.
wait $MODELS_PID
cat $W/logs/models.log
pkill -f "main.py --listen 127.0.0.1 --port 8188"; sleep 2
cd $W/ComfyUI
(setsid nohup $P main.py --listen 127.0.0.1 --port 8188 --input-directory $W/in --output-directory $W/out --disable-auto-launch --preview-method none --max-upload-size 4000 --disable-cuda-malloc > $W/logs/comfy.log 2>&1 < /dev/null &)
for i in $(seq 1 120); do curl -s 127.0.0.1:8188/system_stats >/dev/null && { echo "COMFY UP $(date +%T)"; exit 0; }; sleep 2; done
echo "COMFY DID NOT START"; tail -30 $W/logs/comfy.log
