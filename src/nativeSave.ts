import { isNativeApp } from "./platform";

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || "");
      resolve(result.slice(result.indexOf(",") + 1));
    };
    reader.onerror = () => reject(reader.error ?? new Error("Could not read the image."));
    reader.readAsDataURL(blob);
  });
}

/**
 * The installed Android app cannot download files the way a browser does, so a
 * report is written to the cache and handed to the system share sheet (Files,
 * Photos, Drive, mail…). Returns false in the browser, where the normal
 * download or Web Share path is used instead.
 */
export async function saveReportOnDevice(blob: Blob, fileName: string): Promise<boolean> {
  if (!isNativeApp()) return false;

  const [{ Filesystem, Directory }, { Share }] = await Promise.all([
    import("@capacitor/filesystem"),
    import("@capacitor/share"),
  ]);

  const { uri } = await Filesystem.writeFile({
    path: `reports/${fileName}`,
    data: await blobToBase64(blob),
    directory: Directory.Cache,
    recursive: true,
  });

  await Share.share({
    title: "Daily Habits report",
    url: uri,
    dialogTitle: "Save or share your report",
  });

  return true;
}
