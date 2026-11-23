// Browser-only: everything else in src/io also runs in Node (the CADEC
// converter in scripts/ uses it), so code that needs `document` lives here.

/** Makes the browser download `content` as a file. */
export function saveTextFile(fileName: string, content: string, type = "application/json"): void {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  // Revoke after the click has been handled, so the download isn't cancelled.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
