// oxlint-disable unicorn/require-post-message-target-origin -- Worker thread messages have no target origin.
const { parentPort, workerData } = require("node:worker_threads");

const S_OK = 0;
const E_ABORT = 0x80004004 | 0;
const E_NOINTERFACE = 0x80004002 | 0;
const CLSCTX_INPROC_SERVER = 1;
const COINIT_APARTMENTTHREADED = 2;
// FOF_SILENT | FOF_NOCONFIRMATION | FOF_NOCONFIRMMKDIR | FOF_NOERRORUI: no window, ever.
const FOF_NO_UI = 0x0614;
const FOF_ALLOWUNDO = 0x0040;
const FOF_NO_CONNECTED_ELEMENTS = 0x2000;
const FOFX_RECYCLEONDELETE = 0x00080000;
const FOFX_EARLYFAILURE = 0x00100000;
const TSF_DELETE_RECYCLE_IF_POSSIBLE = 0x80;

// Positions in the COM tables, from ShObjIdl_core.h.
const RELEASE = 2;
const FILE_OPERATION = { setOperationFlags: 5, deleteItem: 18, performOperations: 21, aborted: 22 };
const SINK = { preDeleteItem: 11, postDeleteItem: 12, methods: 19 };

const guid = (text) => {
  const hex = text.replaceAll("-", "");
  const bytes = Buffer.from(hex, "hex");
  bytes.subarray(0, 4).reverse();
  bytes.subarray(4, 6).reverse();
  bytes.subarray(6, 8).reverse();
  return bytes;
};
const CLSID_FILE_OPERATION = guid("3ad05575-8857-4850-9277-11b85bdb8e09");
const IID_FILE_OPERATION = guid("947aab5f-0a5c-4c13-b4d6-4bf7836fc9f8");
const IID_SHELL_ITEM = guid("43826d1e-e718-42ee-bc55-a1e261c37bfe");
const IID_UNKNOWN = guid("00000000-0000-0000-c000-000000000046");
const IID_SINK = guid("04b0f1a7-9490-44bc-96e1-4296a31252e2");

/** `refused` when Windows says before acting that the item would not go to the bin. */
function recycle(path) {
  const koffi = require(workerData.koffiModulePath);
  const ole32 = koffi.load("ole32.dll");
  const shell32 = koffi.load("shell32.dll");
  const CoInitializeEx = ole32.func("__stdcall", "CoInitializeEx", "int", ["void *", "uint32"]);
  const CoUninitialize = ole32.func("__stdcall", "CoUninitialize", "void", []);
  const CoCreateInstance = ole32.func("__stdcall", "CoCreateInstance", "int", [
    "void *",
    "void *",
    "uint32",
    "void *",
    koffi.out(koffi.pointer("void *")),
  ]);
  const SHCreateItemFromParsingName = shell32.func(
    "__stdcall",
    "SHCreateItemFromParsingName",
    "int",
    ["str16", "void *", "void *", koffi.out(koffi.pointer("void *"))],
  );
  const release = koffi.proto("__stdcall", "uint32", ["void *"]);
  const setFlags = koffi.proto("__stdcall", "int", ["void *", "uint32"]);
  const deleteItem = koffi.proto("__stdcall", "int", ["void *", "void *", "void *"]);
  const perform = koffi.proto("__stdcall", "int", ["void *"]);
  const getAborted = koffi.proto("__stdcall", "int", ["void *", koffi.out(koffi.pointer("int32"))]);
  const queryInterface = koffi.proto("__stdcall", "int", ["void *", "void *", "void *"]);
  const preDelete = koffi.proto("__stdcall", "int", ["void *", "uint32", "void *"]);
  const postDelete = koffi.proto("__stdcall", "int", [
    "void *",
    "uint32",
    "void *",
    "int",
    "void *",
  ]);

  const pointerSize = koffi.sizeof("void *");
  const method = (object, index) =>
    koffi.decode(koffi.decode(object, "void *"), index * pointerSize, "void *");
  const invoke = (object, index, type, ...args) =>
    koffi.call(method(object, index), type, object, ...args);
  const check = (step, result) => {
    if (result < 0) throw new Error(`${step} failed with 0x${(result >>> 0).toString(16)}.`);
  };

  let refused = false;
  let recycled = false;
  let deleteResult = null;

  const sink = koffi.alloc("void *", 1);
  const table = koffi.alloc("void *", SINK.methods);
  const callbacks = [];
  const callback = (type, run) => {
    const pointer = koffi.register(run, koffi.pointer(type));
    callbacks.push(pointer);
    return pointer;
  };
  // The caller cleans the stack in 64-bit Windows, so one no-op serves methods of any shape.
  const accept = callback(perform, () => S_OK);
  const keepAlive = callback(release, () => 1);
  const sinkMethods = Array.from({ length: SINK.methods }, () => accept);
  sinkMethods[0] = callback(queryInterface, (self, iid, out) => {
    const wanted = Buffer.from(koffi.decode(iid, koffi.array("uint8", 16)));
    const known = wanted.equals(IID_UNKNOWN) || wanted.equals(IID_SINK);
    koffi.encode(out, "void *", known ? self : null);
    return known ? S_OK : E_NOINTERFACE;
  });
  sinkMethods[1] = keepAlive;
  sinkMethods[RELEASE] = keepAlive;
  sinkMethods[SINK.preDeleteItem] = callback(preDelete, (_self, flags) => {
    if ((flags & TSF_DELETE_RECYCLE_IF_POSSIBLE) !== 0) return S_OK;
    refused = true;
    return E_ABORT;
  });
  sinkMethods[SINK.postDeleteItem] = callback(postDelete, (_self, _flags, _item, result, inBin) => {
    deleteResult = result;
    recycled = result >= 0 && inBin !== null;
    return S_OK;
  });
  koffi.encode(table, "void *", sinkMethods, SINK.methods);
  koffi.encode(sink, "void *", table);

  const opened = [];
  check("CoInitializeEx", CoInitializeEx(null, COINIT_APARTMENTTHREADED));
  try {
    const out = [null];
    check(
      "CoCreateInstance",
      CoCreateInstance(CLSID_FILE_OPERATION, null, CLSCTX_INPROC_SERVER, IID_FILE_OPERATION, out),
    );
    const operation = out[0];
    opened.push(operation);
    const flags =
      FOF_NO_UI |
      FOF_ALLOWUNDO |
      FOF_NO_CONNECTED_ELEMENTS |
      FOFX_RECYCLEONDELETE |
      FOFX_EARLYFAILURE;
    check(
      "SetOperationFlags",
      invoke(operation, FILE_OPERATION.setOperationFlags, setFlags, flags),
    );
    check(
      "SHCreateItemFromParsingName",
      SHCreateItemFromParsingName(path, null, IID_SHELL_ITEM, out),
    );
    const item = out[0];
    opened.push(item);
    check("DeleteItem", invoke(operation, FILE_OPERATION.deleteItem, deleteItem, item, sink));
    const performed = invoke(operation, FILE_OPERATION.performOperations, perform);
    if (refused) return { outcome: "refused" };
    check("PerformOperations", performed);
    if (deleteResult !== null) check("Delete", deleteResult);
    const aborted = [0];
    invoke(operation, FILE_OPERATION.aborted, getAborted, aborted);
    if (aborted[0] !== 0 || !recycled) throw new Error("Windows did not confirm the Recycle Bin.");
    return { outcome: "recycled" };
  } finally {
    for (const object of opened.toReversed()) invoke(object, RELEASE, release);
    CoUninitialize();
    for (const pointer of callbacks) koffi.unregister(pointer);
    koffi.free(table);
    koffi.free(sink);
  }
}

let answer;
try {
  answer = recycle(workerData.path);
} catch (error) {
  answer = { outcome: "failed", detail: String(error?.message ?? error) };
}
parentPort.postMessage(answer);
