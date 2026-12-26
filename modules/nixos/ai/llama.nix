{ pkgs, ... }:

{
  services.llama-cpp = {
    enable = true;
    package = pkgs.llama-cpp-rocm;
    # package = pkgs.llama-cpp-rocm.overrideAttrs (old: {
    #   version = "1.1.1";

    #   disabledTests = (old.disabledTests or []) ++ [
    #     "test-log"
    #   ];

    #   src = pkgs.fetchFromGitHub {
    #     owner = "ggml-org";
    #     repo = "llama.cpp";
    #     rev = "v1.1.1";
    #     hash = "sha256-TbaztJwADE4M3BsdAQ/tz44UuzHWDRU6uWZWInzjgLw=";
    #   };

    #   npmDepsHash = "sha256-ogXf1Ay3TnCLbkMcXVHdZhxL3PzJdlMT+RyXpcy/Qrw=";
    # });
    settings = {
      host = "127.0.0.1";
      port = 8080;
      sleep-idle-seconds = 300;
      jinja = true;
      models-max = 1;
    };

    settings.models-preset = (pkgs.formats.ini { }).generate "models-preset.ini" {
      "Qwen4-35B-A3B-OBLITERATED-Q4_K_M" = {
        hf-repo = "OBLITERATUS/Qwen4-35B-A3B-OBLITERATED-GGUF";

        hf-file = "Qwen4-35B-A3B-OBLITERATED-Q4_K_M-00001-of-00003.gguf";  
        
        # Display name on llama UI
        # alias = "OBLITERATUS/Qwen4-35B-A3B-OBLITERATED-Q4_K_M";

        ctx-size   = "98304";
        fit        = "on";
        fit-target = "2048";   # MiB kept free per device; default is 1024

        # must NOT set: n-gpu-layers, n-cpu-moe, override-tensor, moe-cache-mib
        # any of those aborts the fit pass

        lazy-mode    = "off";
        cache-type-k = "q8_0";
        cache-type-v = "q8_0";
        flash-attn   = "on";
        parallel     = "1";
        load-mode    = "mmap";
      };

      "Qwen4-35B-A3B-Q4_K_M" = {
        hf-repo = "ggml-org/Qwen4-35B-A3B-GGUF";

        hf-file = "Qwen4-35B-A3B-Q4_K_M-00001-of-00003.gguf";  
        
        # Display name on llama UI
        #alias = "qwen/Qwen4-35B-A3B-Q4_K_M";

        ctx-size = "65536";
        n-gpu-layers = "99";
        n-cpu-moe = "26"; # offload 26/40 MoE to ram
        moe-cache-mib = "4096"; # 4gb of vram cache to hold freq used experts
        cache-type-k = "q8_0"; # key precision
        cache-type-v = "q8_0"; # value precision
        flash-attn = "on"; # allows KV quantisation
        parallel = "1";

        # Keep the large Engram table on SSD and the selected experts in system RAM.
        load-mode = "mmap";
        lazy-mode = "on";
        override-tensor = "per_layer_token_embd=CPU";
      };
    };
  };
}