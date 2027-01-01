import { createHash } from "node:crypto";
import { lstatSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// Each digest covers a reviewed flow, including its inputs and referenced subflows.
const reviewed = {
  "auth-band": "d575d6998c33015f420ae80f16d54d353c1b3fec501244d58a97028997861c83",
  "auth-invalid-code": "6f68e9bfb48599e70e0893e01778810e9d798506a8bac5aa0cbbf88df6141efb",
  "auth-promoter": "bb28ef25fc7e465d0345b946aea00baf20120ddc99c2a8f766983084a92048aa",
  "auth-ready": "0cf1f0cb5cbb9a8e0bf2beac48db57bd42a835f1f278c0415ef064e72a12e26e",
  "auth-session-recovery": "f9b717c40c39190e02fdd13d9fe9f4e18fabb3ea0cfdb6bf3a3ce72015382a3d",
  "auth-validation": "c1627677b8c8f19a43ef45a4a18d94581677503a2e48c21b49cda01bce423939",
  "auth-venue": "34020a24904a3f89bd388a06551a3a9d2a45336b4af74478df773b9260df9b68",
  "band-application-actions": "945cd091146c654d7d8dbdd42afabe43a5872fc1af5996a02cbf0a9f25cad718",
  "band-applications": "5956eb3cba79673f54496d1c93a930b0e39c00cb6398aace83e873eb187d4b86",
  "band-readonly": "d56d0095e064ea7d8d86cd85b36d7c5986cb23d99d64448875f61162543ef1c3",
  "booking-history-band": "8f9138165ea2bdf3938501b3403c812df2d9a768ee3ffa50cc33aacf8ec1184a",
  "booking-history-promoter": "89cef4f02bd753d4ac365804da805c0ae82ce3f792647208a36fe4c6b47f4a1e",
  "booking-history-venue": "6ac31b340454146f80ab64ae5e4a55b71b0f8b16421d8bc39b9a30ecee2fa6fe",
  "confirmed-bookings-band": "3fe92d3cfa146e5967e1f99861a089b188e77929cb675dd42ebcddfc2849413a",
  "confirmed-bookings-promoter": "8a5582a72e27af1d40e8166788dd9414c5cd686d2c16dcc888a585fb2458b741",
  "device-challenge": "3485add37a5470b36bbd08a58b51bb690c01dd7b1a474876fde4265fbd4309ad",
  "device-resend": "5563dae69f074f1d507a43155a9fdb675b532ac2d2d739672e63d223aa0760f6",
  "device-verify": "b84518379a1995c081f3490f90335a25732e0267f8dd8609bb82ddeea88ba8c4",
  "profile-band": "81e51ef943910ec84caccffe979916c38d7139a45bc08ef5a93cbc048938323c",
  "profile-edit-band": "03330f07a33118fdaa855ec7770e798f7a3a2b403849056f320db4fb8a69a6e8",
  "profile-promoter": "2e49be4739964b6aaffa59802078510defeaed05155e393add991285461a7af8",
  "profile-venue": "5149df55df78a43926a73809be1191697f4dbdcfc44d6f44bf8198fa298b97ba",
  "promoter-applications": "899fe18ad014b4849a614e0d114a323561c2d8ff8c5ff03899f90132eaa42a56",
  "promoter-event-create-cancel": "2d1996c9cd521ae8fed3eea7fbbca6e2adda4c5f80698da322a87f0bfbb06e75",
  "promoter-event-edit-cancel": "9e1c4c8575c91c07b9f3c8f0c779384a810933341516060fadd3110be999c1f1",
  "promoter-events": "23b1e041d74f2a1cddef2f4f948eb8c9a2799fc5595f907b51b2e7106ba2b4da",
  "promoter-event-validation": "6754363a71a4b9680fc14958f68324f2558e2df52ef2402a6a0897e738fd3fe4",
  "promoter-invitations": "2e4714a96a3b90c6e3b928a8651dd0517d2012ef940810e5fbd7ea9407cf32a8",
  "promoter-slots": "5f991f988466232477fe6cf2333608a04dc2563a8516c290d90852792249e0f4",
  "promoter-venues": "bbe8f793094785338400fe7017fcd4c1eb051e5e3a4585f76145ffc9c31eba3c",
  "registration-navigation": "45d0a5b2216f14f4f318f7bcefa11f70f771e3003b328567b2504c05b79ea084",
  "reviews-band": "af883eddec506ef1c0ebed312f46959a49fa0144d80fa08c929b4b9c2b344223",
  "reviews-promoter": "70d7d42ebb3a40adf9ebd74aad6ccbfad26e4da953d30d5e8ab2747633065183",
  "review-submit-validation": "87a6c0d6703c521cf305f046a29f02dec89d1a3fdbf5b1ea63c14be7d0f74b3d",
  "reviews-venue": "b397fa435d3a8794f903d3d0ee44fa426d9e9237c8d660886f7a412ab283f6f6",
  "role-restrictions-band": "da4d467ad45cbd2fa35f728039d446f60d05a202b321f3dda6c1622d2adca373",
  "role-restrictions-promoter": "b12ec93f311f29faecdf031ef05dd1ab5d6e537c7760c651f7acd124a97bec26",
  "role-restrictions-venue": "458d54b16133c8074c409e6bc10d87df922c1e5c140c4512d3f16702e68c0deb",
  "sign-in-submit": "43ffb8f18d4c18f6af165f24c28d623d9e6826b52295b7787c38a03470672138",
  "sign-in": "55d21e554ca06a68c41bebaef1793269d7ed7e7ea5a8cbf320456a2a259dc5f4",
  "sign-out": "f267a96f50bbe6070c8dbc2b64eab52c526aef43b629c81b831b82a35fcdcff8",
  "ticket-reservation-validation": "3776fb5272825ba1e4b26815e2f98fca98ad58abc9c2c7acbed5aad77c5a5c79",
  "tickets-band": "9664673c5bef3f14deaff7c347a6b6ff7d53d41227c4d02bb5f0b028eadb6497",
  "tickets-promoter": "8c36cd8e69288b5c2c9fffb46c46d24eda943cf0ee9b4ecf9cd75bd4c120d123",
  "tickets-venue": "80bf37a3275020114c990db76bcf7113bf83e116261ed6e8b2c901756c03e64e",
  "venue-availability": "ed169dc6b3b0749f01af0c416188af08b4ae0a4a9094805c199f4cdd3760953b",
  "venue-request-response": "44d24872bf1181eb1fe5d57320b1e75cb046efec24ab401407f1de1d6d76615d",
  "venue-response-actions": "38f73870c7d3971a58dc9b97a7152ab39978de09379580b7be4b92915ced05ac",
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
