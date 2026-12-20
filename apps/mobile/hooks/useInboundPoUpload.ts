/**
 * Manual customer PO upload → same API path as WhatsApp/email ingest.
 */
import { useUploadInboundOrder, type InboundOrderMessage } from '@/services/inbound-orders.queries';
import { useBusy, toast } from '@/components/ui';

type InboundPoFileAsset = {
  uri: string;
  name?: string | null;
  mimeType?: string | null;
  /** Present on web document picker — prefer over fetch(uri). */
  file?: File;
};

function base64FromDataUrl(dataUrl: string): string {
  const comma = dataUrl.indexOf(',');
  return comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
}

export function readInboundPoFileAsBase64(asset: InboundPoFileAsset) {
  return new Promise<{ fileContent: string; filename: string; contentType: string }>((resolve, reject) => {
    const filename = asset.name || 'po-upload.bin';
    const contentType = asset.mimeType || guessMimeFromFilename(filename);

    if (asset.uri.startsWith('data:')) {
      resolve({ fileContent: base64FromDataUrl(asset.uri), filename, contentType });
      return;
    }

    const readBlob = (blob: Blob) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        resolve({
          fileContent: base64FromDataUrl(String(reader.result ?? '')),
          filename,
          contentType: blob.type || contentType,
        });
      };
      reader.onerror = () => reject(reader.error ?? new Error('Could not read file'));
      reader.readAsDataURL(blob);
    };

    if (asset.file instanceof File) {
      readBlob(asset.file);
      return;
    }

    void (async () => {
      try {
        const res = await fetch(asset.uri);
        readBlob(await res.blob());
      } catch (e) {
        reject(e instanceof Error ? e : new Error('Could not read file'));
      }
    })();
  });
}

/** Document picker types aligned with backend extractText (PDF, images, Excel, CSV, text). */
function guessMimeFromFilename(filename: string): string {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.xlsx')) return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  if (lower.endsWith('.xlsm')) return 'application/vnd.ms-excel.sheet.macroEnabled.12';
  if (lower.endsWith('.xls')) return 'application/vnd.ms-excel';
  if (lower.endsWith('.csv')) return 'text/csv';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  return 'application/octet-stream';
}

export const INBOUND_PO_UPLOAD_MIME_TYPES = [
  'application/pdf',
  'image/*',
  'text/*',
  'text/csv',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-excel',
  'application/vnd.ms-excel.sheet.macroEnabled.12',
] as const;

type UseInboundPoUploadOptions = {
  onUploaded?: (row: InboundOrderMessage) => void;
};

export function useInboundPoUpload(options?: UseInboundPoUploadOptions) {
  const { busy, run } = useBusy();
  const upload = useUploadInboundOrder();

  const uploadAsset = async (asset: { uri: string; name?: string; mimeType?: string }) => {
    await run(async () => {
      const file = await readInboundPoFileAsBase64(asset);
      const row = await upload.mutateAsync(file);
      toast.success(
        row.status === 'NEEDS_REVIEW'
          ? 'PO read — check items against your catalog'
          : row.status === 'FAILED'
            ? 'Could not read PO — fix in PO inbox'
            : `Status: ${row.status}`,
      );
      options?.onUploaded?.(row);
    });
  };

  const pickUpload = async () => {
    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const { getDocumentAsync } = require('expo-document-picker');
      const result = await getDocumentAsync({
        multiple: false,
        type: [...INBOUND_PO_UPLOAD_MIME_TYPES],
      });
      if (result.canceled || !result.assets?.length) return;
      await uploadAsset(result.assets[0]);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Upload failed');
    }
  };

  return { pickUpload, busy, uploadBusy: upload.isPending };
}