import React, { useState, useEffect, useCallback } from "react";
import {
  X,
  Plus,
  Sparkles,
  Upload,
  Paperclip,
  CheckCircle2,
  AlertTriangle,
  HelpCircle,
  FileText,
  DollarSign,
  ShieldAlert,
} from "lucide-react";
import { useQEMS } from "../../context/QEMSContext";
import { Severity, QualityEvent } from "../../types";
import { aiApi, evidenceApi } from "../../services/api";
import { useQueryClient } from "@tanstack/react-query";

export const NewErrorModal: React.FC = () => {
  const {
    isNewErrorModalOpen,
    setIsNewErrorModalOpen,
    currentUser,
    addQualityEvent,
    setSelectedEventId,
    setActiveSection,
    addToast,
    taxonomy,
    projectUsers,
  } = useQEMS();

  // Derived lists from context
  const employeesList = projectUsers?.length > 0 ? projectUsers : [];
  const auditorsList =
    projectUsers?.filter((u) => u.project_role.includes("QA")) || [];
  const teamsList = taxonomy?.teams || [];
  const processKeys = Object.keys(taxonomy?.processes || {});
  const errorTypesList = Object.values(taxonomy?.processes || {})
    .flatMap((p: any) => p.errorTypes || [])
    .filter((value, index, self) => self.indexOf(value) === index);

  const availableSops = Object.values(taxonomy?.processes || {})
    .map((p: any) => p.defaultSop)
    .filter(Boolean);
  const initialSop =
    availableSops.length > 0 ? (availableSops[0] as any).id : "SOP-GEN-001";

  // Form states — track exact user UUID when selecting a project user
  const [employee, setEmployee] = useState(
    employeesList[0]?.id || "Unassigned",
  );
  const [team, setTeam] = useState(teamsList[0] || "Default Team");
  const [processArea, setProcessArea] = useState(processKeys[0] || "General");
  const [sopId, setSopId] = useState(initialSop);
  const [errorType, setErrorType] = useState(
    errorTypesList[0] || "Unclassified",
  );

  const [otherEmployee, setOtherEmployee] = useState("");
  const [otherProcessArea, setOtherProcessArea] = useState("");
  const [otherSopId, setOtherSopId] = useState("");
  const [otherErrorType, setOtherErrorType] = useState("");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [expectedOutcome, setExpectedOutcome] = useState("");
  const [actualOutcome, setActualOutcome] = useState("");

  // Severity Rubric calculator
  const [finImpact, setFinImpact] = useState<number>(0);
  const [custImpact, setCustImpact] = useState<
    "None" | "Minor Inconvenience" | "Financial Delay" | "Account Blocked"
  >("Financial Delay");
  const [compImpact, setCompImpact] = useState<
    "None" | "Internal Guideline" | "At Risk" | "Breach"
  >("Internal Guideline");
  const [isRepeat, setIsRepeat] = useState(false);

  const queryClient = useQueryClient();
  const [aiLoading, setAiLoading] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [uploadedFiles, setUploadedFiles] = useState<string[]>([]);
  const [attachedFiles, setAttachedFiles] = useState<File[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});

  // Sync defaults once taxonomy/projectUsers load asynchronously
  useEffect(() => {
    if (
      (!employee ||
        employee === "Unassigned" ||
        employee === "No users found") &&
      projectUsers?.length > 0
    ) {
      setEmployee(projectUsers[0].id);
    }
    if (!team && teamsList.length > 0) {
      setTeam(teamsList[0]);
    }
    if (!processArea && processKeys.length > 0) {
      setProcessArea(processKeys[0]);
    }
    if ((!sopId || sopId === "SOP-GEN-001") && availableSops.length > 0) {
      setSopId((availableSops[0] as any).id);
    }
    if (
      (!errorType || errorType === "Unclassified") &&
      errorTypesList.length > 0
    ) {
      setErrorType(errorTypesList[0]);
    }
  }, [projectUsers, taxonomy]);

  // Calculate severity dynamically
  const calculateSeverity = (): Severity => {
    if (compImpact === "Breach" || finImpact >= 5000) return "CRITICAL";
    if (
      compImpact === "At Risk" ||
      finImpact >= 1000 ||
      custImpact === "Account Blocked"
    )
      return "HIGH";
    if (finImpact > 0 || custImpact === "Financial Delay" || isRepeat)
      return "MEDIUM";
    return "LOW";
  };

  const currentSeverity = calculateSeverity();

  // Update team when employee changes (simplified for now, ideally users have default teams)
  const handleEmployeeChange = (empName: string) => {
    setEmployee(empName);
  };

  // AI Assistance: Classify error based on description
  const handleAiClassify = async () => {
    if (!description.trim()) {
      addToast({
        type: "warning",
        title: "Description Needed",
        description:
          "Type a brief error description before running AI classification.",
      });
      return;
    }

    setAiLoading(true);
    try {
      const data = await aiApi.classify({
        description,
        processArea,
        financialImpact: finImpact,
        availableErrorTypes: errorTypesList,
        availableSops: availableSops.map((s: any) => s.id),
      });

      if (data.errorType) {
        const matchedErr = errorTypesList.find(
          (et) =>
            et.toLowerCase() === String(data.errorType).trim().toLowerCase(),
        );
        if (matchedErr) {
          setErrorType(matchedErr);
        } else {
          setErrorType("Other");
          setOtherErrorType(String(data.errorType));
        }
      }
      if (data.sopId) {
        const rawSop = String(data.sopId).trim().toLowerCase();
        const matchedSop = availableSops.find(
          (s: any) =>
            String(s.id).toLowerCase() === rawSop ||
            rawSop.startsWith(String(s.id).toLowerCase()),
        );
        if (matchedSop) {
          setSopId((matchedSop as any).id);
        } else {
          setSopId("Other");
          setOtherSopId(String(data.sopId));
        }
      }
      if (data.suggestedTitle) setTitle(data.suggestedTitle);
      if (data.expectedOutcome) setExpectedOutcome(data.expectedOutcome);
      if (data.actualOutcome) setActualOutcome(data.actualOutcome);

      // Build enriched, clean description inside the description box
      const parts: string[] = [];
      parts.push(String(data.refinedDescription || description).trim());
      const analysisBlocks: string[] = [];
      if (data.possibleReason) {
        analysisBlocks.push(
          `Possible Reason:\n${String(data.possibleReason).trim()}`,
        );
      }
      if (data.probableRootCause) {
        analysisBlocks.push(
          `Probable Root Cause:\n${String(data.probableRootCause).trim()}`,
        );
      }
      if (data.intentAssessment) {
        analysisBlocks.push(
          `Real Error vs. Intentional Check:\n${String(data.intentAssessment).trim()}`,
        );
      }
      if (
        Array.isArray(data.resolutionSuggestions) &&
        data.resolutionSuggestions.length > 0
      ) {
        const bullets = data.resolutionSuggestions
          .map((s: string, i: number) => `${i + 1}. ${String(s).trim()}`)
          .join("\n");
        analysisBlocks.push(`Suggested Resolution:\n${bullets}`);
      } else if (
        typeof data.resolutionSuggestions === "string" &&
        data.resolutionSuggestions.trim()
      ) {
        analysisBlocks.push(
          `Suggested Resolution:\n${data.resolutionSuggestions.trim()}`,
        );
      }
      if (analysisBlocks.length > 0) {
        parts.push(analysisBlocks.join("\n\n"));
      }
      setDescription(parts.join("\n\n"));
      if (errors.description)
        setErrors((prev) => ({ ...prev, description: "" }));

      addToast({
        type: "success",
        title: "AI Classification & Analysis Applied",
        description: `Refined description & classified as "${data.errorType || "Quality Error"}" (${data.suggestedSeverity || currentSeverity}).`,
      });
    } catch (err: any) {
      console.warn("AI classify failed:", err);
      const detail = err?.response?.data?.detail;
      const reason =
        (typeof detail === "object"
          ? detail?.reason || detail?.message
          : detail) ||
        err?.message ||
        "AI service is currently unavailable.";
      addToast({
        type: "warning",
        title: "AI Classification Unavailable",
        description: reason,
      });
    } finally {
      setAiLoading(false);
    }
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      const files = Array.from(e.target.files) as File[];
      const names = files.map((f: File) => f.name);
      setAttachedFiles((prev) => [...prev, ...files]);
      setUploadedFiles((prev) => [...prev, ...names]);
      addToast({
        type: "info",
        title: "Evidence Attached",
        description: `${names.length} file(s) added to evidence packet.`,
      });
    }
  };

  const handleNativeFileUpload = async () => {
    if (window.qems?.files) {
      const filePaths = await window.qems.files.open({
        properties: ["openFile", "multiSelections"],
        filters: [
          {
            name: "Evidence",
            extensions: ["mp3", "wav", "png", "jpg", "jpeg", "pdf"],
          },
        ],
      });
      if (filePaths && filePaths.length > 0) {
        // Extract just the filenames from the paths
        const names = filePaths.map((p) => p.split(/[/\\]/).pop() || p);
        setUploadedFiles((prev) => [...prev, ...names]);
        addToast({
          type: "info",
          title: "Evidence Attached",
          description: `${names.length} file(s) added via native picker.`,
        });
      }
    }
  };

  // Paste handler
  const handlePaste = useCallback(
    async (e: ClipboardEvent) => {
      // If native electron clipboard is available and user presses Ctrl+V
      if (window.qems?.clipboard) {
        const imgDataUrl = await window.qems.clipboard.readImage();
        if (imgDataUrl) {
          try {
            const blob = await (await fetch(imgDataUrl)).blob();
            const fileName = `pasted-image-${Date.now()}.png`;
            const pastedFile = new File([blob], fileName, {
              type: "image/png",
            });
            setAttachedFiles((prev) => [...prev, pastedFile]);
            setUploadedFiles((prev) => [...prev, fileName]);
            addToast({
              type: "info",
              title: "Clipboard Image Attached",
              description: "Image pasted directly from clipboard.",
            });
          } catch {
            addToast({
              type: "warning",
              title: "Clipboard Paste Failed",
              description: "Could not read image data from clipboard.",
            });
          }
          return; // Handled by Electron
        }
      }

      // Fallback to browser standard paste
      if (
        e.clipboardData &&
        e.clipboardData.files &&
        e.clipboardData.files.length > 0
      ) {
        const files = Array.from(e.clipboardData.files) as File[];
        const names = files.map((f) => f.name);
        setAttachedFiles((prev) => [...prev, ...files]);
        setUploadedFiles((prev) => [...prev, ...names]);
        addToast({
          type: "info",
          title: "Clipboard File Attached",
          description: `${names.length} file(s) pasted.`,
        });
      }
    },
    [addToast],
  );

  useEffect(() => {
    if (isNewErrorModalOpen) {
      window.addEventListener("paste", handlePaste);
    }
    return () => {
      window.removeEventListener("paste", handlePaste);
    };
  }, [isNewErrorModalOpen, handlePaste]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    setSubmitError(null);
    const newErrors: Record<string, string> = {};

    if (!title.trim() || title.trim().length < 5) {
      newErrors.title = "Title is required and must be at least 5 characters.";
    }
    if (!description.trim() || description.trim().length < 15) {
      newErrors.description =
        "Description is required and must be at least 15 characters.";
    }
    if (!employee) {
      newErrors.employee = "Please select an employee.";
    }
    if (employee === "Other" && !otherEmployee.trim())
      newErrors.otherEmployee = "Please specify the employee.";
    if (processArea === "Other" && !otherProcessArea.trim())
      newErrors.otherProcessArea = "Please specify the process area.";
    if (sopId === "Other" && !otherSopId.trim())
      newErrors.otherSopId = "Please specify the SOP.";
    if (errorType === "Other" && !otherErrorType.trim())
      newErrors.otherErrorType = "Please specify the error type.";

    if (!sopId) {
      newErrors.sopId = "Please select an applicable SOP standard.";
    }

    if (Object.keys(newErrors).length > 0) {
      setErrors(newErrors);
      addToast({
        type: "warning",
        title: "Validation Errors Detected",
        description: "Please correct the highlighted fields before submitting.",
      });
      return;
    }

    setErrors({});
    setIsSubmitting(true);
    const empObj = employeesList.find(
      (e: any) => e.id === employee || e.name === employee,
    );
    const availableSops = Object.values(taxonomy?.processes || {})
      .map((p: any) => p.defaultSop)
      .filter(Boolean);
    const sopObj = availableSops.find((s: any) => s.id === sopId);

    try {
      const newEv = await addQualityEvent({
        title,
        description,
        employee: empObj
          ? empObj.name
          : employee === "Other"
            ? otherEmployee
            : employee,
        employeeId: empObj?.id || "UNASSIGNED",
        team: team || teamsList[0] || "Default Team",
        teamId: team || teamsList[0] || "Default Team",
        processArea:
          processArea === "Other" ? otherProcessArea : processArea || "General",
        subCategory: "Procedural Compliance",
        errorType:
          errorType === "Other" ? otherErrorType : errorType || "Unclassified",
        severity: currentSeverity,
        status: "Logged",
        owner: currentUser.name,
        createdBy: currentUser.name,
        slaStatus: "On Track",
        slaDueDate: new Date(Date.now() + 48 * 3600 * 1000)
          .toISOString()
          .replace("T", " ")
          .substring(0, 16),
        slaHoursRemaining: 48,
        sopId: sopId === "Other" ? "SOP-CUSTOM" : sopId,
        sopTitle:
          sopId === "Other"
            ? otherSopId
            : sopObj?.name || "Operational SOP Standard",
        financialImpact:
          finImpact > 0 ? `$${finImpact.toLocaleString()}` : undefined,
        customerImpact: custImpact,
        complianceImpact: compImpact,
        expectedOutcome: expectedOutcome.trim() || undefined,
        actualOutcome: actualOutcome.trim() || undefined,
        evidence: uploadedFiles.map((name, i) => {
          const matchedFile =
            attachedFiles.find((f) => f.name === name) || attachedFiles[i];
          const sizeBytes = matchedFile?.size;
          const formattedSize =
            typeof sizeBytes === "number"
              ? sizeBytes >= 1024 * 1024
                ? `${(sizeBytes / (1024 * 1024)).toFixed(1)} MB`
                : `${Math.max(1, Math.round(sizeBytes / 1024))} KB`
              : "Pending";
          return {
            id: `EVD-${Date.now()}-${i}`,
            title: name,
            type: (name.endsWith(".wav") || name.endsWith(".mp3")
              ? "audio"
              : "screenshot") as any,
            fileName: name,
            fileSize: formattedSize,
            uploadedBy: currentUser.name,
            uploadedAt: new Date().toISOString().substring(0, 16),
            description:
              "Evidence captured during operational quality audit sample.",
          };
        }),
        correctiveActions: [],
      });

      if (attachedFiles.length > 0) {
        let uploadFailures = 0;
        let firstUploadError = "";
        for (const file of attachedFiles) {
          try {
            await evidenceApi.upload(newEv.id, file, file.name);
          } catch (uploadErr: any) {
            console.warn("Evidence upload failed:", uploadErr);
            uploadFailures++;
            if (!firstUploadError) {
              firstUploadError =
                uploadErr?.response?.data?.detail ||
                uploadErr?.response?.data?.error?.message ||
                uploadErr?.message ||
                "";
            }
          }
        }
        await queryClient.invalidateQueries({ queryKey: ["events"] });
        if (uploadFailures > 0) {
          addToast({
            type: "warning",
            title: "Partial Evidence Upload",
            description: firstUploadError
              ? `Event created, but ${uploadFailures} file(s) failed: ${firstUploadError}`
              : `Event created, but ${uploadFailures} evidence file(s) failed to upload.`,
          });
        }
      }

      setTitle("");
      setDescription("");
      setExpectedOutcome("");
      setActualOutcome("");
      setFinImpact(0);
      setUploadedFiles([]);
      setAttachedFiles([]);
      setIsNewErrorModalOpen(false);
      setSelectedEventId(newEv.id);
      setActiveSection("QUALITY EVENTS");
    } catch (err: any) {
      console.error(err);
      const errMsg =
        err?.response?.data?.detail ||
        err?.response?.data?.error?.message ||
        err?.message ||
        "Could not create the quality event. Verify backend connectivity.";
      setSubmitError(
        typeof errMsg === "string" ? errMsg : JSON.stringify(errMsg),
      );
      addToast({
        type: "error",
        title: "Submission Failed",
        description:
          typeof errMsg === "string"
            ? errMsg
            : "Could not create the quality event.",
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!isNewErrorModalOpen) return null;

  return (
    <div className="fixed inset-0 bg-slate-900/60  flex items-center justify-center z-50 p-4">
      <div className="bg-qems-bg-white rounded-lg border border-qems-border shadow-xl max-w-3xl w-full max-h-[90vh] flex flex-col overflow-hidden">
        {/* Modal Header */}
        <div className="p-3.5 border-b border-qems-border flex items-center justify-between bg-qems-bg-surface/70 ">
          <div>
            <div className="flex items-center space-x-2">
              <span className="text-[10px] font-bold uppercase tracking-wider text-qems-brand-dark bg-qems-brand-light px-2 py-0.5 rounded border border-qems-brand ">
                Fast Entry Mode (&lt;60s)
              </span>
              <span className="text-xs text-qems-text-disabled ">•</span>
              <span className="text-xs text-qems-text-muted ">
                Auditor:{" "}
                <strong className="text-qems-text-secondary ">
                  {currentUser.name}
                </strong>
              </span>
            </div>
            <h2 className="text-sm font-bold text-qems-text-primary mt-1">
              Log Quality Error Finding
            </h2>
          </div>

          <button
            onClick={() => setIsNewErrorModalOpen(false)}
            className="text-qems-text-disabled hover:text-qems-text-secondary :text-slate-200 p-1 rounded"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Form Body */}
        <form
          onSubmit={handleSubmit}
          noValidate
          className="flex-1 overflow-y-auto p-4 space-y-3.5 text-xs"
        >
          {/* Employee & Queue Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div>
              <label className="block font-semibold text-qems-text-secondary mb-1">
                Employee Evaluated
              </label>
              <select
                value={employee}
                onChange={(e) => handleEmployeeChange(e.target.value)}
                className="w-full px-2.5 py-1.5 bg-qems-bg-surface border border-qems-border rounded text-qems-text-primary "
              >
                {employeesList.map((emp) => (
                  <option key={emp.id} value={emp.id}>
                    {emp.name} ({emp.project_role})
                  </option>
                ))}
                <option value="Unassigned">No One / Unassigned</option>
                <option value="Other">Other (Specify)</option>
              </select>
              {employee === "Other" && (
                <input
                  type="text"
                  placeholder="Specify employee..."
                  value={otherEmployee}
                  onChange={(e) => setOtherEmployee(e.target.value)}
                  className={`mt-2 w-full px-2.5 py-1.5 bg-qems-bg-surface border rounded text-qems-text-primary focus:bg-qems-bg-white transition ${errors.otherEmployee ? "border-rose-500 ring-1 ring-rose-500" : "border-qems-border focus:border-qems-brand"}`}
                />
              )}
            </div>

            <div>
              <label className="block font-semibold text-qems-text-secondary mb-1">
                Process Area
              </label>
              <select
                value={processArea}
                onChange={(e) => setProcessArea(e.target.value)}
                className="w-full px-2.5 py-1.5 bg-qems-bg-surface border border-qems-border rounded text-qems-text-primary "
              >
                {processKeys.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
                {processKeys.length === 0 && (
                  <option value="General">General</option>
                )}
                <option value="Other">Other (Specify)</option>
              </select>
              {processArea === "Other" && (
                <input
                  type="text"
                  placeholder="Specify process area..."
                  value={otherProcessArea}
                  onChange={(e) => setOtherProcessArea(e.target.value)}
                  className={`mt-2 w-full px-2.5 py-1.5 bg-qems-bg-surface border rounded text-qems-text-primary focus:bg-qems-bg-white transition ${errors.otherProcessArea ? "border-rose-500 ring-1 ring-rose-500" : "border-qems-border focus:border-qems-brand"}`}
                />
              )}
            </div>

            <div>
              <label className="block font-semibold text-qems-text-secondary mb-1">
                Standard (SOP)
              </label>
              <select
                value={sopId}
                onChange={(e) => setSopId(e.target.value)}
                className="w-full px-2.5 py-1.5 bg-qems-bg-surface border border-qems-border rounded text-qems-text-primary font-mono text-[11px]"
              >
                {Object.values(taxonomy?.processes || {})
                  .map((p: any) => p.defaultSop)
                  .filter(Boolean)
                  .map((sop: any) => (
                    <option key={sop.id} value={sop.id}>
                      {sop.id} - {sop.title}
                    </option>
                  ))}
                <option value="SOP-GEN-001">
                  SOP-GEN-001 - General Quality Standard
                </option>
                <option value="Other">Other (Specify)</option>
              </select>
              {sopId === "Other" && (
                <input
                  type="text"
                  placeholder="Specify SOP title..."
                  value={otherSopId}
                  onChange={(e) => setOtherSopId(e.target.value)}
                  className={`mt-2 w-full px-2.5 py-1.5 bg-qems-bg-surface border rounded text-qems-text-primary focus:bg-qems-bg-white transition ${errors.otherSopId ? "border-rose-500 ring-1 ring-rose-500" : "border-qems-border focus:border-qems-brand"}`}
                />
              )}
            </div>
          </div>

          {/* Description & AI Button */}
          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <label className="font-semibold text-qems-text-secondary ">
                Defect Description & Context
              </label>
              <button
                type="button"
                onClick={handleAiClassify}
                disabled={aiLoading}
                className="px-2.5 py-1 bg-qems-brand-light hover:bg-qems-brand-light :bg-indigo-900/60 border border-qems-brand text-qems-brand-dark rounded text-[11px] font-semibold flex items-center space-x-1 transition"
              >
                <Sparkles className="w-3 h-3 text-qems-brand-dark " />
                <span>{aiLoading ? "Analyzing..." : "AI Auto-Classify"}</span>
              </button>
            </div>
            <textarea
              rows={6}
              required
              placeholder="Describe the discrepancy observed during quality audit sampling (minimum 15 characters)..."
              value={description}
              onChange={(e) => {
                setDescription(e.target.value);
                if (errors.description)
                  setErrors((prev) => ({ ...prev, description: "" }));
              }}
              className={`w-full px-3 py-2 bg-qems-bg-surface border rounded text-qems-text-primary placeholder-slate-400 focus:bg-qems-bg-white :bg-slate-800 focus:outline-none leading-relaxed transition ${
                errors.description
                  ? "border-rose-500 bg-qems-danger-bg/20 ring-1 ring-rose-500"
                  : "border-qems-border focus:border-qems-brand"
              }`}
            />
            {errors.description && (
              <span className="text-[11px] text-qems-danger font-medium block">
                {errors.description}
              </span>
            )}
          </div>

          {/* Title & Error Type */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label className="block font-semibold text-qems-text-secondary mb-1">
                Defect Title
              </label>
              <input
                type="text"
                required
                placeholder="e.g. Failure to verify SWIFT code on payout"
                value={title}
                onChange={(e) => {
                  setTitle(e.target.value);
                  if (errors.title)
                    setErrors((prev) => ({ ...prev, title: "" }));
                }}
                className={`w-full px-2.5 py-1.5 bg-qems-bg-surface border rounded text-qems-text-primary focus:bg-qems-bg-white :bg-slate-800 transition ${
                  errors.title
                    ? "border-rose-500 bg-qems-danger-bg/20 ring-1 ring-rose-500"
                    : "border-qems-border focus:border-qems-brand"
                }`}
              />
              {errors.title && (
                <span className="text-[11px] text-qems-danger font-medium block mt-1">
                  {errors.title}
                </span>
              )}
            </div>
            <div>
              <label className="block font-semibold text-qems-text-secondary mb-1">
                Error Type
              </label>
              <select
                value={errorType}
                onChange={(e) => setErrorType(e.target.value)}
                className="w-full px-2.5 py-1.5 bg-qems-bg-surface border border-qems-border rounded text-qems-text-primary "
              >
                {errorTypesList.map((et) => (
                  <option key={et} value={et}>
                    {et}
                  </option>
                ))}
                {errorTypesList.length === 0 && (
                  <option value="Unclassified">Unclassified</option>
                )}
                <option value="Other">Other (Specify)</option>
              </select>
              {errorType === "Other" && (
                <input
                  type="text"
                  placeholder="Specify error type..."
                  value={otherErrorType}
                  onChange={(e) => setOtherErrorType(e.target.value)}
                  className={`mt-2 w-full px-2.5 py-1.5 bg-qems-bg-surface border rounded text-qems-text-primary focus:bg-qems-bg-white transition ${errors.otherErrorType ? "border-rose-500 ring-1 ring-rose-500" : "border-qems-border focus:border-qems-brand"}`}
                />
              )}
            </div>
          </div>

          {/* Expected vs Actual */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label className="block font-semibold text-emerald-800 mb-1">
                Expected Outcome
              </label>
              <input
                type="text"
                placeholder="Standard procedural result"
                value={expectedOutcome}
                onChange={(e) => setExpectedOutcome(e.target.value)}
                className="w-full px-2.5 py-1.5 bg-qems-success-bg/50 border border-emerald-200 rounded text-qems-text-primary "
              />
            </div>
            <div>
              <label className="block font-semibold text-rose-800 mb-1">
                Actual Outcome
              </label>
              <input
                type="text"
                placeholder="What actually occurred"
                value={actualOutcome}
                onChange={(e) => setActualOutcome(e.target.value)}
                className="w-full px-2.5 py-1.5 bg-qems-danger-bg/50 border border-rose-200 rounded text-qems-text-primary "
              />
            </div>
          </div>

          {/* Guided Severity Calculator */}
          <div className="p-3 bg-qems-bg-surface rounded border border-qems-border space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="font-bold text-qems-text-primary uppercase tracking-wider text-[11px]">
                Guided Severity Calculator
              </span>
              <div className="flex items-center space-x-1.5">
                <span className="text-qems-text-muted ">
                  Calculated Severity:
                </span>
                <span
                  className={`px-2 py-0.5 rounded font-bold font-mono ${
                    currentSeverity === "CRITICAL"
                      ? "bg-rose-100 text-rose-800 border border-rose-300 "
                      : currentSeverity === "HIGH"
                        ? "bg-amber-100 text-amber-800 border border-amber-300 "
                        : "bg-blue-100 text-blue-800 border border-blue-300 "
                  }`}
                >
                  {currentSeverity}
                </span>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div>
                <label className="block text-qems-text-muted mb-1 font-medium">
                  Financial Exposure ($)
                </label>
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={finImpact}
                  onChange={(e) => setFinImpact(Number(e.target.value) || 0)}
                  className="w-full px-2.5 py-1.5 bg-qems-bg-white border border-qems-border rounded font-mono text-qems-text-primary "
                />
              </div>

              <div>
                <label className="block text-qems-text-muted mb-1 font-medium">
                  Customer Impact
                </label>
                <select
                  value={custImpact}
                  onChange={(e) => setCustImpact(e.target.value as any)}
                  className="w-full px-2.5 py-1.5 bg-qems-bg-white border border-qems-border rounded text-qems-text-primary "
                >
                  <option value="None">None</option>
                  <option value="Minor Inconvenience">
                    Minor Inconvenience
                  </option>
                  <option value="Financial Delay">Financial Delay</option>
                  <option value="Account Blocked">Account Blocked</option>
                </select>
              </div>

              <div>
                <label className="block text-qems-text-muted mb-1 font-medium">
                  Regulatory / Legal
                </label>
                <select
                  value={compImpact}
                  onChange={(e) => setCompImpact(e.target.value as any)}
                  className="w-full px-2.5 py-1.5 bg-qems-bg-white border border-qems-border rounded text-qems-text-primary "
                >
                  <option value="None">None</option>
                  <option value="Internal Guideline">Internal Guideline</option>
                  <option value="At Risk">At Risk</option>
                  <option value="Breach">Direct Breach</option>
                </select>
              </div>
            </div>
          </div>

          {/* Evidence Upload */}
          <div className="space-y-1.5">
            <label className="block font-semibold text-qems-text-secondary ">
              Evidence Attachments (Audio, Transcript, Screenshot, PDF)
            </label>
            <div className="border border-dashed border-slate-300 rounded p-3 text-center hover:bg-qems-bg-surface :bg-slate-800 cursor-pointer relative transition">
              <input
                type="file"
                multiple
                accept=".pdf,.png,.jpg,.jpeg,.webp,.gif,.csv,.txt,.doc,.docx,.xlsx,.mp3,.wav,.m4a,.ogg,.webm"
                onChange={handleFileUpload}
                className="absolute inset-0 opacity-0 cursor-pointer"
              />
              <Upload className="w-4 h-4 mx-auto text-qems-text-disabled mb-1" />
              <div className="text-qems-text-secondary font-medium">
                Click or drag files here to attach evidence (or Ctrl+V to paste)
              </div>
              <div className="text-[10px] text-qems-text-disabled ">
                Images, PDF, DOC/DOCX, XLSX, CSV, TXT, MP3, WAV, M4A, OGG up to
                25MB
              </div>
            </div>

            {uploadedFiles.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {uploadedFiles.map((fn, idx) => (
                  <span
                    key={idx}
                    className="inline-flex items-center space-x-1 px-2 py-0.5 rounded bg-qems-bg-secondary text-qems-text-secondary font-mono text-[11px] border border-qems-border "
                  >
                    <Paperclip className="w-3 h-3 text-qems-text-disabled" />
                    <span>{fn}</span>
                  </span>
                ))}
              </div>
            )}
          </div>

          {submitError && (
            <div className="p-2.5 rounded border border-rose-300 bg-rose-50 text-rose-800 text-[11px] font-medium">
              {submitError}
            </div>
          )}

          {/* Form Actions */}
          <div className="pt-3 border-t border-qems-border flex items-center justify-between">
            <div className="text-[11px] text-qems-text-disabled ">
              SLA will automatically set to{" "}
              <strong className="text-qems-text-muted ">48 hours</strong> upon
              submission.
            </div>

            <div className="flex items-center space-x-2">
              <button
                type="button"
                onClick={() => setIsNewErrorModalOpen(false)}
                className="px-3 py-1.5 border border-qems-border rounded text-qems-text-muted hover:bg-qems-bg-surface :bg-slate-800 font-medium"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isSubmitting}
                className="px-3.5 py-1.5 bg-qems-brand hover:bg-qems-brand-dark disabled:opacity-60 text-white rounded font-semibold flex items-center space-x-1.5 transition"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>{isSubmitting ? "Saving..." : "Save Quality Event"}</span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
