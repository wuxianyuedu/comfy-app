/** Three.js 浏览器端渲染脚本（P3-B② + VRM 预览）。
 *
 *  这是被 esbuild bundle 后内联进 HTML 的固定脚本 —— **不是用户代码**。
 *  它只从 `window.__CODEFILM_PLAN__`（服务端注入的 JSON 数据）读 RenderPlan，
 *  用 three 建场景、逐帧把画面画到 canvas，并通过 `window.__renderFrame(frame)`
 *  暴露给宿主（Playwright）按帧截图。
 *
 *  绝不 `eval`、不 `import()` 外来模块、不发网络请求。 */
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { VRM, VRMLoaderPlugin } from "@pixiv/three-vrm";

/** 场景里的一个几何体（导出以纳入 API 文档，ISSUE #5380）。 */
export type Primitive = {
  id: string;
  kind: "box" | "sphere";
  position: { x: number; y: number; z: number };
  size: { height: number; width: number };
};
/** 某一帧对某个角色的姿态指令（导出以纳入 API 文档，ISSUE #5380）。 */
export type FrameCmd = { actorId: string; frame: number; pose: string; shotId: string };
/** VRM 角色预览输入（导出以纳入 API 文档）。 */
export type VrmCharacter = { actorId: string; dataUrl: string; modelRef: string };
/** 注入到浏览器端的渲染计划（导出以纳入 API 文档，ISSUE #5380）。 */
export type Plan = {
  entities: Array<Primitive>;
  fps: number;
  frames: Array<FrameCmd>;
  totalFrames: number;
  vrmCharacters?: Array<VrmCharacter>;
};

declare global {
  /* 用 var / function 声明全局（不用 interface 扩展 Window：§ 类型定义一致性）。 */
  var __CODEFILM_PLAN__: Plan | undefined;
  /** 渲染指定帧并**立即**导出 PNG data URL。
   *  必须在同一次调用里 render + toDataURL：headless swiftshader 下跨调用
   *  WebGL 缓冲区会被清空（toDataURL 拿到白屏），而 readPixels 当场读是对的。 */
  function __renderFrame(frame: number): Promise<string> | string;
}

const rawPlan = window.__CODEFILM_PLAN__;
if (rawPlan === undefined) {
  throw new Error("缺少渲染计划数据");
}
const plan: Plan = rawPlan;

const width = 1280;
const height = 720;
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0a_0a_0f);
const camera = new THREE.PerspectiveCamera(50, width / height, 0.1, 1000);
camera.position.set(0, 1.2, 3.2);
camera.lookAt(0, 0.9, 0);

scene.add(new THREE.AmbientLight(0xff_ff_ff, 1.2));
const key = new THREE.DirectionalLight(0x7c_5c_fc, 2.2);
key.position.set(5, 10, 7);
scene.add(key);
const rim = new THREE.DirectionalLight(0xff_5c_a8, 1.4);
rim.position.set(-6, 6, -5);
scene.add(rim);

const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setSize(width, height);
document.body.append(renderer.domElement);
document.body.style.margin = "0";
/* body 背景不写死色值（主题色出口）：scene.background 已铺满画布，无需重复。 */

/** 世界坐标 → three 场景坐标（合同用平面 x/y，three 用 x/y 竖直 + z 深度）。 */
function scenePosition(entity: Primitive): THREE.Vector3 {
  return new THREE.Vector3(entity.position.x * 0.6, entity.size.height * 0.3, entity.position.z);
}

const meshes = new Map<string, THREE.Mesh | THREE.Group>();
for (const entity of plan.entities) {
  const geometry =
    entity.kind === "box"
      ? new THREE.BoxGeometry(entity.size.width, entity.size.height, 0.6)
      : new THREE.SphereGeometry(entity.size.width * 0.5, 24, 16);
  const material = new THREE.MeshStandardMaterial({
    color: 0x7c_5c_fc,
    metalness: 0.3,
    roughness: 0.5,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.copy(scenePosition(entity));
  mesh.userData.baseY = mesh.position.y;
  mesh.userData.entityId = entity.id;
  scene.add(mesh);
  meshes.set(entity.id, mesh);
}

const floor = new THREE.Mesh(
  new THREE.PlaneGeometry(40, 40),
  new THREE.MeshStandardMaterial({ color: 0x14_14_20, roughness: 0.9 }),
);
floor.rotation.x = -Math.PI / 2;
scene.add(floor);

/** 载入 GLTF 后取 VRM 实例（插件把 `VRM` 挂在 `gltf.userData.vrm`；非 VRM 资产没有它）。 */
function asVrm(value: unknown): VRM | undefined {
  return value instanceof VRM ? value : undefined;
}

async function loadVrms(): Promise<void> {
  const chars = plan.vrmCharacters ?? [];
  const loader = new GLTFLoader();
  loader.register((parser) => new VRMLoaderPlugin(parser));
  let index = 0;
  for (const c of chars) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- VRM 按序加载，保证稳定摆位
    const gltf = await loader.loadAsync(c.dataUrl);
    const rawVrm: unknown = gltf.userData.vrm;
    const vrm = asVrm(rawVrm);
    const root = vrm?.scene ?? gltf.scene;
    root.position.set((index - (chars.length - 1) / 2) * 0.8, 0, 0);
    root.rotation.y = Math.PI;
    root.userData.baseY = root.position.y;
    root.userData.entityId = c.actorId;
    root.userData.vrm = vrm;
    scene.add(root);
    meshes.set(c.actorId, root);
    index += 1;
  }
  if (chars.length > 0) {
    // 有 VRM 时隐藏占位几何，避免重叠
    for (const entity of plan.entities) {
      const m = meshes.get(entity.id);
      if (m && m instanceof THREE.Mesh && chars.some((c) => c.actorId === entity.id)) {
        m.visible = false;
      }
    }
  }
}

let ready: Promise<void> | null = null;
async function ensureReady(): Promise<void> {
  ready ??= loadVrms();
  await ready;
}

/** 按全局帧渲染：命中该帧的姿态指令决定实体高度（起跳 / 下蹲），其余保持中立。 */
window.__renderFrame = async (frame: number): Promise<string> => {
  await ensureReady();
  const commands = plan.frames.filter((f) => f.frame === frame);
  for (const mesh of meshes.values()) {
    const rawBase: unknown = mesh.userData.baseY;
    const rawId: unknown = mesh.userData.entityId;
    if (typeof rawBase !== "number" || typeof rawId !== "string") {
      continue;
    }
    const cmd = commands.find((c) => c.actorId === rawId);
    mesh.position.y = rawBase + (cmd === undefined ? 0 : cmd.pose.includes("下沉") ? -0.3 : 0.35);
    const rawVrm: unknown = mesh.userData.vrm;
    const vrm = asVrm(rawVrm);
    if (vrm !== undefined) {
      vrm.update(1 / Math.max(1, plan.fps));
    }
  }
  renderer.render(scene, camera);

  /* headless swiftshader 下 WebGL canvas 的 toDataURL 拿到白屏（合成层未同步），
   * 但 gl.readPixels 当场读到的是正确像素。把像素拷到 2D canvas 再导出。 */
  const gl = renderer.getContext();
  const w = renderer.domElement.width;
  const h = renderer.domElement.height;
  const pixels = new Uint8Array(w * h * 4);
  gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
  const flip = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    flip.set(pixels.subarray((h - 1 - y) * w * 4, (h - y) * w * 4), y * w * 4);
  }
  const out2d = document.createElement("canvas");
  out2d.width = w;
  out2d.height = h;
  const ctx = out2d.getContext("2d");
  if (ctx === null) {
    throw new Error("2D canvas 不可用");
  }
  ctx.putImageData(new ImageData(flip, w, h), 0, 0);
  return out2d.toDataURL("image/png");
};

void ensureReady().then(() => {
  void window.__renderFrame(0);
});
