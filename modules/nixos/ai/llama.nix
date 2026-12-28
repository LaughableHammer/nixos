{ pkgs, ... }:

{
  services.llama-cpp = {
    enable = true;
    package = pkgs.llama-cpp-rocm;
    settings = {
      host = "127.0.0.1";
      port = 8080;
      sleep-idle-seconds = 300;
      jinja = true;
      models-max = 1;
    };

    settings.models-preset = (pkgs.formats.ini { }).generate "models-preset.ini" {
      "Qwen4-35B-A3B-Q4_K_M" = {
        hf-repo = "ggml-org/Qwen4-35B-A3B-GGUF";

        hf-file = "Qwen4-35B-A3B-Q4_K_M-00001-of-00003.gguf";  
        
        # Display name on llama UI
        #alias = "qwen/Qwen4-35B-A3B-Q4_K_M";

        ctx-size = "131072";
        n-gpu-layers = "99";
        n-cpu-moe = "34"; # offload 34/40 MoE to ram
        moe-cache-mib = "4096"; # 4gb of vram cache to hold freq used experts
        cache-type-k = "q8_0"; # key precision
        cache-type-v = "q8_0"; # value precision
        flash-attn = "on"; # allows KV quantisation
        parallel = "1";

        spec-type = "draft-mtp";
        spec-draft-n-max = "3"; # updated head tolerates 3 (acc 0.85/0.68/0.54), measure
        # Draft is a 256-expert MoE; it belongs on the GPU, not shared with system RAM.
        spec-draft-ngl = "99";

        # Keep the large Engram table on SSD and the selected experts in system RAM.
        load-mode = "mmap";
        lazy-mode = "on";
        override-tensor = "per_layer_token_embd=CPU";
      };
    };
  };
}