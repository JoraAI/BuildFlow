/**
 * Manual customer PO upload → same API path as WhatsApp/email ingest.
 */
import { useUploadInboundOrder, type InboundOrderMessage } from '@/services/inbound-orders.queries';
import { useBusy, toast } from '@/components/ui';
import { pickImage } from '@/utils/pick-image';

export function readInboundPoFileAsBase64(asset: { uri: string; name?: string; mimeType?: string }) {
  return new Promise<{ fileContent: string; filename: string; contentType: string }>((resolve, reject) => {
    void (async () => {
      try {
        const res = await fetch(asset.uri);
        const blob = await res.blob();
        const reader = new FileReader();
        reader.onloadend = () => {
          const str = reader.result as string;
          const comma = str.indexOf(',');
          resolve({
            fileContent: comma >= 0 ? str.slice(comma + 1) : str,
            filename: asset.name || 'po.pdf',
            contentType: asset.mimeType || 'application/pdf',
          });
        };
        reader.onerror = reject;
        reader.readAsDataURL(blob);
      } catch (e) {
        reject(e);
      }
    })();
  });
}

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
        type: ['application/pdf', 'image/*', 'text/*'],
      });
      if (result.canceled || !result.assets?.length) return;
      await uploadAsset(result.assets[0]);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Upload failed');
    }
  };

  const pickPhoto = async () => {
    const result = await pickImage({ fromCamera: true, quality: 0.85 });
    if (result.canceled || !result.assets?.[0]) return;
    const a = result.assets[0];
    await uploadAsset({
      uri: a.uri,
      name: a.fileName ?? 'po.jpg',
      mimeType: a.mimeType ?? 'image/jpeg',
    });
  };

  return { pickUpload, pickPhoto, busy, uploadBusy: upload.isPending };
}