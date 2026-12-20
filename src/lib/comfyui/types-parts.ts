/* ── 各节点类型的**输入**类型表。它只覆盖最常用的节点，但信号量很高；
 *    其余一律回落到按名字推断的启发式函数 `inferInputTypeByName`。 */
export const INPUT_TYPES: Record<string, Record<string, string>> = {
  KSampler: {
    model: "MODEL",
    positive: "CONDITIONING",
    negative: "CONDITIONING",
    latent_image: "LATENT",
    seed: "INT",
    steps: "INT",
    cfg: "FLOAT",
    denoise: "FLOAT",
    sampler_name: "COMBO",
    scheduler: "COMBO",
    control: "CONTROL_NET",
  },
  KSamplerAdvanced: {
    model: "MODEL",
    positive: "CONDITIONING",
    negative: "CONDITIONING",
    latent_image: "LATENT",
  },
  CLIPTextEncode: {
    clip: "CLIP",
    text: "STRING",
  },
  CLIPTextEncodeSDXL: {
    clip_g: "CLIP",
    clip_l: "CLIP",
    width: "INT",
    height: "INT",
    text_g: "STRING",
    text_l: "STRING",
  },
  CheckpointLoaderSimple: {
    ckpt_name: "COMBO",
  },
  UNETLoader: {
    unet_name: "COMBO",
    weight_dtype: "COMBO",
  },
  UNetLoader: {
    unet_name: "COMBO",
  },
  CLIPLoader: {
    clip_name: "COMBO",
    type: "COMBO",
  },
  DualCLIPLoader: {
    clip_name1: "COMBO",
    clip_name2: "COMBO",
    type: "COMBO",
  },
  VAELoader: {
    vae_name: "COMBO",
  },
  ControlNetLoader: {
    control_net_name: "COMBO",
  },
  VAEDecode: {
    samples: "LATENT",
    vae: "VAE",
  },
  VAEEncode: {
    pixels: "IMAGE",
    vae: "VAE",
  },
  EmptyLatentImage: {
    width: "INT",
    height: "INT",
    batch_size: "INT",
  },
  LoadImage: {
    image: "COMBO",
    upload: "IMAGE",
  },
  SaveImage: {
    filename_prefix: "STRING",
    images: "IMAGE",
  },
  LoraLoader: {
    model: "MODEL",
    clip: "CLIP",
    lora_name: "COMBO",
    strength_model: "FLOAT",
    strength_clip: "FLOAT",
  },
  ControlNetApply: {
    conditioning: "CONDITIONING",
    control_net: "CONTROL_NET",
    image: "IMAGE",
    strength: "FLOAT",
  },
  ConditioningCombine: {
    conditioning_1: "CONDITIONING",
    conditioning_2: "CONDITIONING",
  },
  ConditioningAverage: {
    conditioning_to: "CONDITIONING",
    conditioning_from: "CONDITIONING",
    conditioning_to_strength: "FLOAT",
  },
  ImageScale: {
    image: "IMAGE",
    upscale_method: "COMBO",
    width: "INT",
    height: "INT",
    crop: "COMBO",
  },
  ImageUpscaleWithModel: {
    upscale_model: "UPSCALE_MODEL",
    image: "IMAGE",
  },
  LatentUpscale: {
    samples: "LATENT",
    upscale_method: "COMBO",
    width: "INT",
    height: "INT",
    crop: "COMBO",
  },
  SetLatentNoiseMask: {
    samples: "LATENT",
    mask: "MASK",
  },
};
