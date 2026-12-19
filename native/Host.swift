import AppKit
import Darwin
import Foundation

let maximum = 256 * 1024
func readExactly(_ count: Int) throws -> Data {
  var result = Data()
  while result.count < count {
    let data = FileHandle.standardInput.readData(ofLength: count - result.count)
    if data.isEmpty { throw NSError(domain: "Melie", code: 1) }
    result.append(data)
  }
  return result
}
func reply(_ data: Data) {
  var size = UInt32(data.count).littleEndian
  FileHandle.standardOutput.write(Data(bytes: &size, count: 4))
  FileHandle.standardOutput.write(data)
}
func fail(_ text: String) {
  let object: [String: Any] = ["ok": false, "error": text]
  if let data = try? JSONSerialization.data(withJSONObject: object) { reply(data) }
}
func connectSocket(_ path: String) -> Int32? {
  let fd = socket(AF_UNIX, SOCK_STREAM, 0)
  guard fd >= 0 else { return nil }
  var timeout = timeval(tv_sec: 5, tv_usec: 0)
  setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &timeout, socklen_t(MemoryLayout<timeval>.size))
  setsockopt(fd, SOL_SOCKET, SO_SNDTIMEO, &timeout, socklen_t(MemoryLayout<timeval>.size))
  var noSignal: Int32 = 1
  setsockopt(fd, SOL_SOCKET, SO_NOSIGPIPE, &noSignal, socklen_t(MemoryLayout<Int32>.size))
  var address = sockaddr_un()
  address.sun_family = sa_family_t(AF_UNIX)
  let bytes = Array(path.utf8) + [0]
  guard bytes.count <= MemoryLayout.size(ofValue: address.sun_path) else {
    close(fd)
    return nil
  }
  withUnsafeMutableBytes(of: &address.sun_path) { $0.copyBytes(from: bytes) }
  let result = withUnsafePointer(to: &address) {
    $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
      connect(fd, $0, socklen_t(MemoryLayout<sockaddr_un>.size))
    }
  }
  if result != 0 {
    close(fd)
    return nil
  }
  return fd
}
func wakeApplication(testMode: Bool) -> URL? {
  let environment = ProcessInfo.processInfo.environment
  let helperDirectory = URL(fileURLWithPath: CommandLine.arguments[0]).deletingLastPathComponent()
  let configURL =
    testMode && environment["MELIE_LAUNCH_CONFIG"] != nil
    ? URL(fileURLWithPath: environment["MELIE_LAUNCH_CONFIG"]!)
    : helperDirectory.appendingPathComponent("launch.json")
  guard let data = try? Data(contentsOf: configURL),
    let config = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
    let path = config["bundlePath"] as? String, path.hasPrefix("/"),
    let bundle = Bundle(url: URL(fileURLWithPath: path)),
    let identifier = bundle.bundleIdentifier,
    // An in-place rollback can leave the updated helper beside the previous app.
    identifier == "__MAC_BUNDLE_ID__" || identifier == "app.clivo.desktop"
  else { return nil }
  let lock = configURL.appendingPathExtension("wake-lock")
  if let attributes = try? FileManager.default.attributesOfItem(atPath: lock.path),
    let date = attributes[.modificationDate] as? Date, Date().timeIntervalSince(date) < 30
  {
    return lock
  }
  try? FileManager.default.removeItem(at: lock)
  let lockFd = open(lock.path, O_CREAT | O_EXCL | O_WRONLY, 0o600)
  guard lockFd >= 0 else { return lock }
  close(lockFd)
  let options = NSWorkspace.OpenConfiguration()
  options.activates = false
  options.arguments = ["--melie-background"]
  if testMode {
    guard let directory = config["testDataDir"] as? String else { return lock }
    options.createsNewApplicationInstance = true
    options.environment = ["MELIE_DATA_DIR": directory]
  }
  NSWorkspace.shared.openApplication(at: URL(fileURLWithPath: path), configuration: options) {
    _, _ in
  }
  return lock
}
do {
  guard CommandLine.arguments.count > 1,
    CommandLine.arguments[1] == "chrome-extension://__EXTENSION_ID__/"
  else {
    fail("The extension is not authorized for this Melie bridge.")
    exit(1)
  }
  let header = try readExactly(4)
  let length = header.withUnsafeBytes { UInt32(littleEndian: $0.loadUnaligned(as: UInt32.self)) }
  guard length > 0 && length <= maximum else {
    fail("The capture is too large.")
    exit(1)
  }
  let input = try readExactly(Int(length))
  guard let request = try JSONSerialization.jsonObject(with: input) as? [String: Any],
    request["version"] as? Int == 1,
    let operation = request["operation"] as? String,
    ["capture", "annotate", "context", "collections", "status", "open"].contains(operation)
  else {
    fail("This operation is not available to the browser.")
    exit(0)
  }
  let testMode = ProcessInfo.processInfo.environment["MELIE_TEST_MODE"] == "1"
  let suffix = testMode ? "-test" : ""
  let path = NSTemporaryDirectory() + "clivo-\(getuid())\(suffix).sock"
  var connection = connectSocket(path)
  if connection == nil && request["wake"] as? Bool == true && operation != "status" {
    let lock = wakeApplication(testMode: testMode)
    if lock != nil {
      let deadline = Date().addingTimeInterval(9)
      while connection == nil && Date() < deadline {
        RunLoop.current.run(until: Date().addingTimeInterval(0.1))
        connection = connectSocket(path)
      }
      if connection != nil, let lock = lock { try? FileManager.default.removeItem(at: lock) }
    }
  }
  guard let fd = connection else {
    fail("Saved in browser — waiting for Melie. Open the app or repair its bridge, then retry.")
    exit(0)
  }
  defer { close(fd) }
  var message = input
  message.append(10)
  let sent = message.withUnsafeBytes { raw -> Bool in
    var offset = 0
    while offset < raw.count {
      let count = write(fd, raw.baseAddress!.advanced(by: offset), raw.count - offset)
      if count <= 0 { return false }
      offset += count
    }
    return true
  }
  guard sent else {
    fail("Connection interrupted. Your capture remains in the browser.")
    exit(0)
  }
  var response = Data()
  var buffer = [UInt8](repeating: 0, count: 8192)
  while response.count <= maximum {
    let count = read(fd, &buffer, buffer.count)
    if count <= 0 { break }
    response.append(contentsOf: buffer.prefix(count))
    if response.contains(10) { break }
  }
  guard let newline = response.firstIndex(of: 10), response.count <= maximum else {
    fail("Melie did not confirm saving. Retry with the same capture.")
    exit(0)
  }
  reply(response.subdata(in: 0..<newline))
} catch {
  fail("The capture message could not be read. It was not saved.")
}
