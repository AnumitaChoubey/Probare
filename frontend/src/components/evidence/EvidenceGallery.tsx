import React, { useEffect, useMemo, useState } from 'react';
import {
  Volume2,
  FileCode,
  FileSpreadsheet,
  FileText,
  Download,
  ExternalLink,
  Eye,
  X,
  Image as ImageIcon,
  Play,
} from 'lucide-react';
import { useQEMS } from '../../context/QEMSContext';
import { EvidenceItem } from '../../types';
import { evidenceApi } from '../../services/api';
import { formatEventId } from '../../services/api/events';

type EnrichedEvidence = EvidenceItem & {
  eventId: string;
  eventNumber?: string;
  eventTitle: string;
  sopId: string;
};

export const EvidenceGallery: React.FC = () => {
  const { events, setSelectedEventId, setActiveSection, addToast } = useQEMS();
  const [filterType, setFilterType] = useState<string>('ALL');
  const [previewUrls, setPreviewUrls] = useState<Record<string, string>>({});
  const [failedPreviews, setFailedPreviews] = useState<Record<string, boolean>>({});
  const [modalItem, setModalItem] = useState<{ item: EnrichedEvidence; url: string } | null>(null);
  const [loadingId, setLoadingId] = useState<string | null>(null);

  const allEvidence: EnrichedEvidence[] = useMemo(() => {
    const list: EnrichedEvidence[] = [];
    (events || []).forEach((ev) => {
      (ev.evidence || []).forEach((evItem) => {
        list.push({
          ...evItem,
          eventId: ev.id,
          eventNumber: ev.eventNumber,
          eventTitle: ev.title,
          sopId: ev.sopId,
        });
      });
    });
    return list;
  }, [events]);

  const filteredEvidence = useMemo(() => {
    return allEvidence.filter((e) => {
      if (filterType === 'ALL') return true;
      if (filterType === 'document') return e.type === 'document' || e.type === 'pdf';
      return e.type === filterType;
    });
  }, [allEvidence, filterType]);

  // Preload signed inline URLs for image evidence thumbnails
  useEffect(() => {
    let cancelled = false;
    const toFetch = filteredEvidence.filter(
      (item) => item.type === 'screenshot' && !previewUrls[item.id] && !failedPreviews[item.id]
    );
    if (toFetch.length === 0) return;

    Promise.allSettled(
      toFetch.map(async (item) => {
        const url = await evidenceApi.getDownloadUrl(item.eventId, item.id, true);
        return { id: item.id, url };
      })
    ).then((results) => {
      if (cancelled) return;
      const nextUrls: Record<string, string> = {};
      const nextFailed: Record<string, boolean> = {};
      results.forEach((res, idx) => {
        const item = toFetch[idx];
        if (res.status === 'fulfilled' && res.value.url) {
          nextUrls[item.id] = res.value.url;
        } else {
          nextFailed[item.id] = true;
        }
      });
      if (Object.keys(nextUrls).length > 0) {
        setPreviewUrls((prev) => ({ ...prev, ...nextUrls }));
      }
      if (Object.keys(nextFailed).length > 0) {
        setFailedPreviews((prev) => ({ ...prev, ...nextFailed }));
      }
    });

    return () => {
      cancelled = true;
    };
  }, [filteredEvidence, previewUrls, failedPreviews]);

  const openEvent = (id: string) => {
    setSelectedEventId(id);
    setActiveSection('QUALITY EVENTS');
  };

  const handleView = async (item: EnrichedEvidence) => {
    setLoadingId(item.id);
    try {
      const url = previewUrls[item.id] || (await evidenceApi.getDownloadUrl(item.eventId, item.id, true));
      setPreviewUrls((prev) => ({ ...prev, [item.id]: url }));
      setModalItem({ item, url });
    } catch (err: any) {
      addToast({
        type: 'error',
        title: 'Preview Failed',
        description: err?.response?.data?.detail || `Unable to load preview for ${item.fileName}.`,
      });
    } finally {
      setLoadingId(null);
    }
  };

  const handleLoadAudio = async (item: EnrichedEvidence) => {
    setLoadingId(item.id);
    try {
      const url = await evidenceApi.getDownloadUrl(item.eventId, item.id, true);
      setPreviewUrls((prev) => ({ ...prev, [item.id]: url }));
    } catch (err: any) {
      addToast({
        type: 'error',
        title: 'Audio Load Failed',
        description: err?.response?.data?.detail || `Unable to load audio for ${item.fileName}.`,
      });
    } finally {
      setLoadingId(null);
    }
  };

  const handleDownload = async (eventId: string, evidenceId: string, fileName: string) => {
    try {
      const url = await evidenceApi.getDownloadUrl(eventId, evidenceId, false);
      window.open(url, '_blank', 'noopener,noreferrer');
      addToast({
        type: 'info',
        title: 'Evidence Download Ready',
        description: `Downloading ${fileName} with verified SHA-256 chain of custody.`,
      });
    } catch (err: any) {
      addToast({
        type: 'error',
        title: 'Download Failed',
        description: err?.response?.data?.detail || `Unable to retrieve download URL for ${fileName}.`,
      });
    }
  };

  return (
    <div className="p-4 sm:p-5 lg:p-6 space-y-4 max-w-7xl mx-auto">
      {/* Header */}
      <div className="bg-qems-bg-white border border-qems-border rounded-lg p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div>
          <div className="flex items-center space-x-2">
            <span className="text-[10px] font-bold uppercase tracking-wider text-amber-800 bg-qems-warning-bg px-2 py-0.5 rounded border border-amber-200">
              Chain of Custody
            </span>
            <span className="text-xs text-qems-text-disabled">•</span>
            <span className="text-xs font-medium text-qems-text-muted">
              Audit Evidence Archive
            </span>
          </div>
          <h1 className="text-base font-bold text-qems-text-primary mt-1 tracking-tight">
            Quality Evidence Repository & Media Gallery
          </h1>
          <p className="text-xs text-qems-text-muted mt-0.5">
            Preview uploaded call recordings, PDFs, documents, and quality event screenshots directly from cloud storage.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <button
            onClick={() => setFilterType('ALL')}
            className={`px-2.5 py-1.5 rounded font-medium border transition ${
              filterType === 'ALL'
                ? 'bg-qems-brand text-white border-qems-brand-dark'
                : 'bg-qems-bg-white text-qems-text-secondary border-qems-border hover:bg-qems-bg-surface'
            }`}
          >
            All Types ({allEvidence.length})
          </button>
          <button
            onClick={() => setFilterType('audio')}
            className={`px-2.5 py-1.5 rounded font-medium border transition ${
              filterType === 'audio'
                ? 'bg-qems-brand text-white border-qems-brand-dark'
                : 'bg-qems-bg-white text-qems-text-secondary border-qems-border hover:bg-qems-bg-surface'
            }`}
          >
            Audio Calls
          </button>
          <button
            onClick={() => setFilterType('screenshot')}
            className={`px-2.5 py-1.5 rounded font-medium border transition ${
              filterType === 'screenshot'
                ? 'bg-qems-brand text-white border-qems-brand-dark'
                : 'bg-qems-bg-white text-qems-text-secondary border-qems-border hover:bg-qems-bg-surface'
            }`}
          >
            Images
          </button>
          <button
            onClick={() => setFilterType('document')}
            className={`px-2.5 py-1.5 rounded font-medium border transition ${
              filterType === 'document'
                ? 'bg-qems-brand text-white border-qems-brand-dark'
                : 'bg-qems-bg-white text-qems-text-secondary border-qems-border hover:bg-qems-bg-surface'
            }`}
          >
            Docs & PDFs
          </button>
        </div>
      </div>

      {/* Empty State */}
      {filteredEvidence.length === 0 && (
        <div className="bg-qems-bg-white border border-dashed border-qems-border rounded-lg p-10 text-center text-xs text-qems-text-muted">
          No evidence files match this filter yet. Attach files when logging a quality event or from the event workspace.
        </div>
      )}

      {/* Evidence Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
        {filteredEvidence.map((item) => {
          const inlineUrl = previewUrls[item.id];
          const isPdf = item.type === 'pdf' || item.fileName.toLowerCase().endsWith('.pdf');

          return (
            <div
              key={item.id}
              className="bg-qems-bg-white border border-qems-border rounded-lg p-3.5 hover:border-qems-brand transition space-y-3 flex flex-col justify-between shadow-xs"
            >
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center space-x-2 min-w-0">
                    {item.type === 'audio' ? (
                      <Volume2 className="w-4 h-4 text-qems-brand-dark shrink-0" />
                    ) : item.type === 'screenshot' ? (
                      <FileCode className="w-4 h-4 text-qems-success shrink-0" />
                    ) : isPdf ? (
                      <FileText className="w-4 h-4 text-rose-600 shrink-0" />
                    ) : (
                      <FileSpreadsheet className="w-4 h-4 text-qems-warning shrink-0" />
                    )}
                    <span className="font-mono text-xs font-bold text-qems-text-primary truncate" title={item.fileName}>
                      {item.fileName}
                    </span>
                  </div>
                  <span className="text-[10px] text-qems-text-disabled font-mono shrink-0">{item.fileSize}</span>
                </div>

                {/* Real Audio Player */}
                {item.type === 'audio' && (
                  inlineUrl ? (
                    <audio controls src={inlineUrl} className="w-full h-9" />
                  ) : (
                    <button
                      type="button"
                      onClick={() => handleLoadAudio(item)}
                      disabled={loadingId === item.id}
                      className="w-full bg-slate-900 hover:bg-slate-800 rounded p-2.5 text-white flex items-center justify-between text-xs border border-slate-800 transition"
                    >
                      <span className="flex items-center space-x-2">
                        <Play className="w-3.5 h-3.5 fill-white" />
                        <span>{loadingId === item.id ? 'Loading audio...' : 'Play Audio Recording'}</span>
                      </span>
                      <span className="text-[10px] text-slate-400 font-mono">{item.fileSize}</span>
                    </button>
                  )
                )}

                {/* Real Image Thumbnail */}
                {item.type === 'screenshot' && (
                  <div
                    onClick={() => handleView(item)}
                    className="bg-qems-bg-surface rounded border border-qems-border overflow-hidden cursor-pointer group relative h-44 flex items-center justify-center"
                  >
                    {inlineUrl && !failedPreviews[item.id] ? (
                      <>
                        <img
                          src={inlineUrl}
                          alt={item.fileName}
                          onError={() => setFailedPreviews((prev) => ({ ...prev, [item.id]: true }))}
                          className="w-full h-full object-contain bg-slate-100"
                        />
                        <div className="absolute inset-0 bg-slate-900/0 group-hover:bg-slate-900/30 transition flex items-center justify-center">
                          <span className="opacity-0 group-hover:opacity-100 px-2.5 py-1 bg-white/95 rounded text-[11px] font-semibold text-slate-900 shadow flex items-center space-x-1">
                            <Eye className="w-3 h-3" />
                            <span>View Full Image</span>
                          </span>
                        </div>
                      </>
                    ) : (
                      <div className="text-center p-4 space-y-1.5">
                        <ImageIcon className="w-6 h-6 mx-auto text-qems-text-disabled" />
                        <div className="text-[11px] text-qems-text-muted">
                          {failedPreviews[item.id] ? 'Click View to open image' : 'Loading image preview...'}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Real PDF / Document Preview Card */}
                {(item.type === 'document' || item.type === 'pdf') && (
                  <div
                    onClick={() => handleView(item)}
                    className="bg-qems-bg-surface hover:bg-qems-bg-secondary/60 rounded p-3 border border-qems-border text-xs text-qems-text-muted cursor-pointer transition flex items-center justify-between"
                  >
                    <div className="min-w-0">
                      <div className="text-[10px] font-bold text-qems-text-disabled uppercase">
                        {isPdf ? 'PDF Document' : 'Attached Document'}
                      </div>
                      <div className="text-[11px] font-medium text-qems-text-primary mt-0.5 truncate">
                        {item.description || item.title || item.fileName}
                      </div>
                    </div>
                    <span className="px-2 py-1 rounded bg-qems-bg-white border border-qems-border text-[10px] font-semibold text-qems-brand-dark shrink-0">
                      {loadingId === item.id ? 'Opening...' : 'Preview'}
                    </span>
                  </div>
                )}

                <div className="text-xs text-qems-text-muted pt-1">
                  Linked Case:{' '}
                  <button
                    onClick={() => openEvent(item.eventId)}
                    className="font-mono font-bold text-qems-brand-dark hover:underline"
                  >
                    {formatEventId({ id: item.eventId, eventNumber: item.eventNumber })}
                  </button>
                  <div className="text-[11px] text-qems-text-muted truncate">{item.eventTitle}</div>
                </div>
              </div>

              <div className="pt-2 border-t border-qems-border-light flex items-center justify-between text-[10px] text-qems-text-disabled">
                <span className="truncate max-w-[130px]">By: {item.uploadedBy}</span>
                <div className="flex items-center space-x-2.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleView(item)}
                    disabled={loadingId === item.id}
                    className="text-qems-text-secondary hover:text-qems-brand-dark font-semibold flex items-center space-x-1"
                  >
                    <Eye className="w-3 h-3" />
                    <span>View</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDownload(item.eventId, item.id, item.fileName)}
                    className="text-qems-text-muted hover:text-qems-brand-dark font-medium flex items-center space-x-1"
                  >
                    <Download className="w-3 h-3" />
                    <span>Download</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => openEvent(item.eventId)}
                    className="text-qems-brand-dark hover:underline font-medium"
                  >
                    Case
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Inline Media Lightbox / Preview Modal */}
      {modalItem && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setModalItem(null)}
        >
          <div
            className="bg-qems-bg-white border border-qems-border rounded-lg shadow-2xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-qems-border bg-qems-bg-surface flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-xs font-bold font-mono text-qems-text-primary truncate">
                  {modalItem.item.fileName}
                </h3>
                <p className="text-[11px] text-qems-text-muted truncate">
                  Case {formatEventId({ id: modalItem.item.eventId, eventNumber: modalItem.item.eventNumber })} • {modalItem.item.fileSize}
                </p>
              </div>
              <div className="flex items-center space-x-2 shrink-0">
                <button
                  type="button"
                  onClick={() => window.open(modalItem.url, '_blank', 'noopener,noreferrer')}
                  className="px-2.5 py-1 border border-qems-border rounded text-xs font-medium text-qems-text-secondary hover:bg-qems-bg-white inline-flex items-center space-x-1"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>Open Tab</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    handleDownload(modalItem.item.eventId, modalItem.item.id, modalItem.item.fileName)
                  }
                  className="px-2.5 py-1 bg-qems-brand hover:bg-qems-brand-dark text-white rounded text-xs font-semibold inline-flex items-center space-x-1"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download</span>
                </button>
                <button
                  type="button"
                  onClick={() => setModalItem(null)}
                  className="p-1 rounded text-qems-text-muted hover:bg-qems-bg-secondary"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="p-4 flex-1 overflow-auto bg-slate-100 flex items-center justify-center min-h-[300px]">
              {modalItem.item.type === 'screenshot' ? (
                <img
                  src={modalItem.url}
                  alt={modalItem.item.fileName}
                  className="max-w-full max-h-[75vh] object-contain rounded shadow-sm bg-white"
                />
              ) : modalItem.item.type === 'audio' ? (
                <div className="w-full max-w-lg bg-white p-6 rounded-lg border border-qems-border space-y-3 text-center">
                  <Volume2 className="w-8 h-8 mx-auto text-qems-brand-dark" />
                  <p className="text-xs font-semibold text-qems-text-primary">{modalItem.item.fileName}</p>
                  <audio controls autoPlay src={modalItem.url} className="w-full" />
                </div>
              ) : modalItem.item.type === 'pdf' || modalItem.item.fileName.toLowerCase().endsWith('.pdf') ? (
                <iframe
                  src={modalItem.url}
                  title={modalItem.item.fileName}
                  className="w-full h-[75vh] rounded border border-qems-border bg-white"
                />
              ) : (
                <div className="bg-white p-6 rounded-lg border border-qems-border text-center space-y-3 max-w-md">
                  <FileSpreadsheet className="w-8 h-8 mx-auto text-qems-warning" />
                  <p className="text-xs text-qems-text-secondary">
                    Browser preview is not available for this document format. Open it in a new tab or download it.
                  </p>
                  <button
                    type="button"
                    onClick={() =>
                      handleDownload(modalItem.item.eventId, modalItem.item.id, modalItem.item.fileName)
                    }
                    className="px-3 py-1.5 bg-qems-brand text-white rounded text-xs font-semibold inline-flex items-center space-x-1.5"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Download {modalItem.item.fileName}</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
