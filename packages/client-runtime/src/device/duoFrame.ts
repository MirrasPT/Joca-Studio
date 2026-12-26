import {
  BoxGeometry,
  CylinderGeometry,
  ExtrudeGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  Shape,
  ShapeGeometry,
} from "three";

// Display proportions of the two canvases the Duo viewer draws into.
const SCREEN_HEIGHT = 9.5;
const INNER_WIDTH = (SCREEN_HEIGHT * 1600) / 1125;
const COVER_WIDTH = (SCREEN_HEIGHT * 784) / 1140;
const BEZEL = 0.3;
const HALF_WIDTH = INNER_WIDTH / 2 + BEZEL;
const HEIGHT = SCREEN_HEIGHT + 2 * BEZEL;
const DEPTH = 0.45;
const BEVEL = 0.05;

/** A rectangle from `from` to `to`, rounded only at the ends that are not on the hinge. */
function outline(from: number, to: number, height: number, radius: number) {
  const top = height / 2;
  const left = from === 0 ? 0 : radius;
  const right = to === 0 ? 0 : radius;
  const path = new Shape();
  path.moveTo(from + left, -top);
  path.lineTo(to - right, -top);
  if (right) path.quadraticCurveTo(to, -top, to, -top + right);
  path.lineTo(to, top - right);
  if (right) path.quadraticCurveTo(to, top, to - right, top);
  path.lineTo(from + left, top);
  if (left) path.quadraticCurveTo(from, top, from, top - left);
  path.lineTo(from, -top + left);
  if (left) path.quadraticCurveTo(from, -top, from + left, -top);
  path.closePath();
  return path;
}

/**
 * Our own plain folding phone, drawn in code: two halves hinged on the inner face, one cover
 * display outside and a split display inside. `createDuoScene` finds the parts by name.
 */
export function createDuoFrame() {
  const metal = new MeshStandardMaterial({ color: 0xb5bcc7, metalness: 0.88, roughness: 0.27 });
  const glass = new MeshPhysicalMaterial({ color: 0x141820, roughness: 0.2, clearcoat: 1 });
  const back = new MeshStandardMaterial({ color: 0x424b5d, metalness: 0.45, roughness: 0.32 });
  const screen = new MeshBasicMaterial({ color: 0x080a10 });
  const asset = new Group();
  const part = (group: Group, mesh: Mesh, z = 0, name = "") => {
    mesh.name = name;
    mesh.position.z = z;
    group.add(mesh);
    return mesh;
  };
  const half = (name: "left-half" | "right-half", from: number, to: number) => {
    const group = new Group();
    group.name = name;
    const body = new ExtrudeGeometry(outline(from, to, HEIGHT, 0.9), {
      depth: DEPTH - 2 * BEVEL,
      bevelEnabled: true,
      bevelSize: BEVEL,
      bevelThickness: BEVEL,
      bevelOffset: -BEVEL,
      bevelSegments: 3,
    });
    body.translate(0, 0, BEVEL - DEPTH);
    part(group, new Mesh(body, metal));
    const face = outline(from, to, HEIGHT, 0.9);
    part(group, new Mesh(new ShapeGeometry(face), glass), 0.005);
    // Turned in the geometry, so the display's own coordinates still face the viewer of the back.
    const rear = new ShapeGeometry(outline(-to, -from, HEIGHT, 0.9)).rotateY(Math.PI);
    part(group, new Mesh(rear, back), -DEPTH - 0.005);
    asset.add(group);
    return group;
  };
  const display = (from: number, to: number) =>
    new ShapeGeometry(outline(from, to, SCREEN_HEIGHT, 0.6));

  const left = half("left-half", -HALF_WIDTH, 0);
  const right = half("right-half", 0, HALF_WIDTH);
  part(left, new Mesh(display(-INNER_WIDTH / 2, 0), screen), 0.02, "inner-display-left");
  part(right, new Mesh(display(0, INNER_WIDTH / 2), screen), 0.02, "inner-display-right");
  const cover = display(-COVER_WIDTH / 2, COVER_WIDTH / 2)
    .rotateY(Math.PI)
    .translate(-HALF_WIDTH / 2, 0, 0);
  part(left, new Mesh(cover, screen), -DEPTH - 0.02, "cover-display");
  const key = new Mesh(new BoxGeometry(0.12, 1.6, DEPTH * 0.6), metal);
  key.position.set(HALF_WIDTH + 0.04, 1.8, -DEPTH / 2);
  right.add(key);
  // Fills the wedge that opens at the back as the halves close.
  const spine = new CylinderGeometry(
    DEPTH,
    DEPTH,
    HEIGHT - 0.1,
    24,
    1,
    false,
    Math.PI / 2,
    Math.PI,
  );
  asset.add(new Mesh(spine, metal));

  return {
    asset,
    dispose() {
      asset.traverse((object) => {
        if (object instanceof Mesh) object.geometry.dispose();
      });
      for (const material of [metal, glass, back, screen]) material.dispose();
    },
  };
}
