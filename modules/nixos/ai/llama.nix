{ pkgs, ... }:

{
  services.llama-cpp = {
    enable = true;
    # package = pkgs.llama-cpp-rocm;
    package = pkgs.llama-cpp-rocm.overrideAttrs (old: {
      version = "1.1.1";

      disabledTests = (old.disabledTests or []) ++ [
        "test-log"
      ];

      src = pkgs.fetchFromGitHub {
        owner = "ggml-org";
        repo = "llama.cpp";
        rev = "v1.1.1";
        hash = "sha256-TbaztJwADE4M3BsdAQ/tz44UuzHWDRU6uWZWInzjgLw=";
      };

      npmDepsHash = "sha256-QtlMC9hCg/FG6oy5r5vwZKudJuLi1VoBuWnwHT86uEI=";
    });
    settings = {
      host = "127.0.0.1";
      port = 8080;
      jinja = true;
      models-max = 1;
    };

    settings.models-preset = (pkgs.formats.ini { }).generate "models-preset.ini" {
      # Tuned for 16 GB VRAM with part of the MoE expert weights in system RAM.
      "Qwen4-35B-A3B-Q4_K_M" = {
        # Extract from the model URL on HuggingFace
        hf-repo = "ggml-org/Qwen4-35B-A3B-GGUF";

        # Click on a quantization (e.g Q4_K_M) on HuggingFace to see the file name
        hf-file = "Qwen4-35B-A3B-Q4_K_M-00001-of-00003.gguf";  
        
        # Display name on llama UI
        alias = "qwen/Qwen4-35B-A3B-Q4_K_M";

        ctx-size = "65536";
        n-gpu-layers = "99";
        n-cpu-moe = "28"; # offload 28/40 MoE to ram
        moe-cache-mib = "3072"; # 3gb of vram cache to hold freq used experts
        cache-type-k = "q8_0"; # key precision
        cache-type-v = "q8_0"; # value precision
        parallel = "1";

        # Keep the large Engram table on SSD and the selected experts in system RAM.
        load-mode = "mmap";
        lazy-mode = "on";
        override-tensor = "per_layer_token_embd=CPU";
      };
    };
  };
}