import { createHash } from "node:crypto";
import { lstatSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// Each digest covers a reviewed flow, including its inputs and referenced subflows.
const reviewed = {
  "auth-band": "cb00a86f5485a91e706cc5dd94a98194c3d6d5fac45fba5e6673051862982c3f",
  "auth-invalid-code": "6f68e9bfb48599e70e0893e01778810e9d798506a8bac5aa0cbbf88df6141efb",
  "auth-promoter": "bb28ef25fc7e465d0345b946aea00baf20120ddc99c2a8f766983084a92048aa",
  "auth-ready": "0cf1f0cb5cbb9a8e0bf2beac48db57bd42a835f1f278c0415ef064e72a12e26e",
  "auth-session-recovery": "f9b717c40c39190e02fdd13d9fe9f4e18fabb3ea0cfdb6bf3a3ce72015382a3d",
  "auth-validation": "c1627677b8c8f19a43ef45a4a18d94581677503a2e48c21b49cda01bce423939",
  "auth-venue": "34020a24904a3f89bd388a06551a3a9d2a45336b4af74478df773b9260df9b68",
  "band-application-actions": "003428e1c6af4fd73298aadbbb361bbdf4c9c039ab3934a7143e98b77f3030c8",
  "band-applications": "19af6cf263d374d818a73e1b5c2b4f725ecc1d4345a081c86d521fe95cb8edad",
  "band-readonly": "dfaced623cbd611938f57b827c911d9927662070a7cdd9ba4cfe7aa97ebdb924",
  "booking-history-band": "7003057f43f1780cb9b3d6b161c28bc776e6786b562ed59b439a1724f59fb315",
  "booking-history-promoter": "24cbe39103abb99dfe62369a43037382b70eac2fd7f685b8e01a23268206a227",
  "booking-history-venue": "95454a80c0479a1f44b807e21e36a457ebdb47fff5719de1041ca8294f4842fe",
  "confirmed-bookings-band": "9d305e2dc09e73d391ffe5503d4a5527cb4315a48b08c68020c20c1e25f9dfd0",
  "confirmed-bookings-promoter": "5a82ea8b08ccdd305315d80e327d4529423e2fc97ef3274959d5049d69867d1c",
  "device-challenge": "3485add37a5470b36bbd08a58b51bb690c01dd7b1a474876fde4265fbd4309ad",
  "device-resend": "5563dae69f074f1d507a43155a9fdb675b532ac2d2d739672e63d223aa0760f6",
  "device-verify": "b84518379a1995c081f3490f90335a25732e0267f8dd8609bb82ddeea88ba8c4",
  "profile-band": "81e51ef943910ec84caccffe979916c38d7139a45bc08ef5a93cbc048938323c",
  "profile-edit-band": "03330f07a33118fdaa855ec7770e798f7a3a2b403849056f320db4fb8a69a6e8",
  "profile-promoter": "2e49be4739964b6aaffa59802078510defeaed05155e393add991285461a7af8",
  "profile-venue": "5149df55df78a43926a73809be1191697f4dbdcfc44d6f44bf8198fa298b97ba",
  "promoter-applications": "899fe18ad014b4849a614e0d114a323561c2d8ff8c5ff03899f90132eaa42a56",
  "promoter-event-create-cancel": "95dd0742e5e92cae393b6c879f82cdc6203e29e0815fa7a0173bf7ea76a34e53",
  "promoter-event-edit-cancel": "9e1c4c8575c91c07b9f3c8f0c779384a810933341516060fadd3110be999c1f1",
  "promoter-events": "23b1e041d74f2a1cddef2f4f948eb8c9a2799fc5595f907b51b2e7106ba2b4da",
  "promoter-event-validation": "6754363a71a4b9680fc14958f68324f2558e2df52ef2402a6a0897e738fd3fe4",
  "promoter-invitations": "2e4714a96a3b90c6e3b928a8651dd0517d2012ef940810e5fbd7ea9407cf32a8",
  "promoter-slots": "ef003882ca196e512f9f492d1d71189239d4a954bb044b8ba9ea2a39e9d8b07b",
  "promoter-venues": "bbe8f793094785338400fe7017fcd4c1eb051e5e3a4585f76145ffc9c31eba3c",
  "registration-navigation": "45d0a5b2216f14f4f318f7bcefa11f70f771e3003b328567b2504c05b79ea084",
  "reviews-band": "af883eddec506ef1c0ebed312f46959a49fa0144d80fa08c929b4b9c2b344223",
  "reviews-promoter": "70d7d42ebb3a40adf9ebd74aad6ccbfad26e4da953d30d5e8ab2747633065183",
  "review-submit-validation": "87a6c0d6703c521cf305f046a29f02dec89d1a3fdbf5b1ea63c14be7d0f74b3d",
  "reviews-venue": "b397fa435d3a8794f903d3d0ee44fa426d9e9237c8d660886f7a412ab283f6f6",
  "role-restrictions-band": "da4d467ad45cbd2fa35f728039d446f60d05a202b321f3dda6c1622d2adca373",
  "role-restrictions-promoter": "5d4170222ef6cb183dee84033e1499fe957f81663de6f0522344e56921abedb8",
  "role-restrictions-venue": "9ff2d76703c61201ab9a9a4f81845ebdd50f0b2cf9c9d2a283b38a7531fbf0bf",
  "sign-in-submit": "43ffb8f18d4c18f6af165f24c28d623d9e6826b52295b7787c38a03470672138",
  "sign-in": "55d21e554ca06a68c41bebaef1793269d7ed7e7ea5a8cbf320456a2a259dc5f4",
  "sign-out": "f267a96f50bbe6070c8dbc2b64eab52c526aef43b629c81b831b82a35fcdcff8",
  "ticket-reservation-validation": "3776fb5272825ba1e4b26815e2f98fca98ad58abc9c2c7acbed5aad77c5a5c79",
  "tickets-band": "9664673c5bef3f14deaff7c347a6b6ff7d53d41227c4d02bb5f0b028eadb6497",
  "tickets-promoter": "8c36cd8e69288b5c2c9fffb46c46d24eda943cf0ee9b4ecf9cd75bd4c120d123",
  "tickets-venue": "80bf37a3275020114c990db76bcf7113bf83e116261ed6e8b2c901756c03e64e",
  "venue-availability": "72733903994b1008eeb7c94c64392f2df681bc0d6747983c6f8fda176593fed1",
  "venue-request-response": "44d24872bf1181eb1fe5d57320b1e75cb046efec24ab401407f1de1d6d76615d",
  "venue-response-actions": "13b51c9af66cfd37c1a5ce1ee195dc713817ac19b125ba2a9734016938ed255d",
};

const blocked = {
  "band-application-actions": "may apply to an existing event without run ownership or cleanup",
  "promoter-event-create-cancel": "publishes and cancels without enrolled sessions or verified cleanup",
  "profile-edit-band": "taps Save on a shared profile without a safe restoration mechanism",
  "promoter-event-validation": "taps Publish without a run-scoped cleanup mechanism",
};

function auditFlows(directory, expected = reviewed) {
  const found = readdirSync(directory).filter((file) => file.endsWith(".yaml")).sort();
  const expectedFiles = Object.keys(expected).map((name) => `${name}.yaml`).sort();
  if (JSON.stringify(found) !== JSON.stringify(expectedFiles)) {
    throw new Error("Maestro flow files do not match the reviewed inventory; review and classify changes first.");
  }
  const snapshots = new Map();
  for (const [name, digest] of Object.entries(expected)) {
    if (!/^[a-z0-9-]+$/.test(name) || !/^[a-f0-9]{64}$/.test(digest)) {
      throw new Error("Invalid Maestro flow review inventory.");
    }
    const path = join(directory, `${name}.yaml`);
    if (!lstatSync(path).isFile()) throw new Error(`${name}: reviewed flow must be a regular file.`);
    const contents = readFileSync(path);
    if (createHash("sha256").update(contents).digest("hex") !== digest) {
      throw new Error(`${name}: flow changed since safety review.`);
    }
    snapshots.set(name, contents);
  }
  return snapshots;
}

function assertRunnable(name, snapshots, visiting = new Set()) {
  if (Object.hasOwn(blocked, name)) throw new Error(`${name} is blocked: ${blocked[name]}.`);
  const contents = snapshots.get(name);
  if (!contents) throw new Error(`${name}: no reviewed Maestro flow exists.`);
  if (visiting.has(name)) throw new Error(`${name}: cyclic Maestro subflows are not allowed.`);
  visiting.add(name);
  for (const match of contents.toString("utf8").matchAll(/^\s*-\s*runFlow:\s*["']?([a-z0-9-]+)\.yaml["']?\s*$/gm)) {
    assertRunnable(match[1], snapshots, visiting);
  }
  visiting.delete(name);
}

function stageFlows(snapshots, directory) {
  for (const [name, contents] of snapshots) {
    if (!Object.hasOwn(blocked, name)) {
      writeFileSync(join(directory, `${name}.yaml`), contents, { flag: "wx", mode: 0o400 });
    }
  }
}

function rolesForFlows(chosen, smokeFlows, roleFlowRoles) {
  const selected = new Set();
  for (const flow of chosen) {
    if (smokeFlows.includes(flow)) continue;
    const role = roleFlowRoles.get(flow);
    if (!["band", "promoter", "venue"].includes(role)) {
      throw new Error(`${flow}: no reviewed account role is configured.`);
    }
    selected.add(role);
  }
  return [...selected];
}

export { assertRunnable, auditFlows, blocked, reviewed, rolesForFlows, stageFlows };
