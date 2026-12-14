// pdf.js ships no types for its worker bundle; pdf-thumb.ts only hands the module to pdf.js unchanged.
declare module "pdfjs-dist/build/pdf.worker.mjs" {
  export const WorkerMessageHandler: unknown;
}
