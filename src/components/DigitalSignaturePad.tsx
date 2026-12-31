import React, { useRef, useState, useEffect, useCallback } from "react";
import { PenTool, RotateCcw, Check, AlertCircle, FileText, Eraser } from "lucide-react";
import { useApp } from "../context/AppContext";
import { localize, translateUserRole } from "../lib/i18n";

interface DigitalSignaturePadProps {
  signerName: string;
  signerBond?: string;
  signerEmail?: string;
  onSignatureCapture: (dataUrl: string, method?: "DRAWN" | "TYPED_NAME") => void;
  onClear?: () => void;
  initialSignature?: string;
  disabled?: boolean;
}

export const DigitalSignaturePad: React.FC<DigitalSignaturePadProps> = ({
  signerName,
  signerBond = "Aluno(a)",
  signerEmail,
  onSignatureCapture,
  onClear,
  initialSignature,
  disabled = false,
}) => {
  const { language } = useApp();
  const languageRef = useRef(language);
  languageRef.current = language;
  const l = (pt: string, en: string) => localize(language, pt, en);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  // Stable references for parent callbacks to prevent canvas re-initialization on parent re-renders
  const onSignatureCaptureRef = useRef(onSignatureCapture);
  onSignatureCaptureRef.current = onSignatureCapture;

  const onClearRef = useRef(onClear);
  onClearRef.current = onClear;

  // Single-pointer and stroke state tracking refs (pure imperative state, no re-render cycle triggers)
  const activePointerIdRef = useRef<number | null>(null);
  const isDrawingRef = useRef(false);
  const pointsInStrokeRef = useRef(0);
  const totalStrokesRef = useRef(0);
  const lastPointRef = useRef<{ x: number; y: number } | null>(null);
  const strokeHistoryRef = useRef<ImageData[]>([]);

  // React state for UI presentation
  const [hasSignature, setHasSignature] = useState(false);
  const [strokeHistory, setStrokeHistory] = useState<ImageData[]>([]);
  const [penColor, setPenColor] = useState<string>("#0f172a"); // Default Navy/Black
  const penColorRef = useRef<string>("#0f172a");
  penColorRef.current = penColor;

  const [penWidth] = useState<number>(2.5);
  const [signatureMode, setSignatureMode] = useState<"draw" | "type">("draw");
  const [typedName, setTypedName] = useState(
    signerName &&
      signerName !== "Proprietário / Receptor" &&
      signerName !== "Owner / Recipient" &&
      signerName !== "Aluno / Servidor" &&
      signerName !== "Student / Staff"
      ? signerName
      : ""
  );
  const [typedFont, setTypedFont] = useState<"cursive" | "serif" | "sans">("cursive");

  // Synchronize typedName whenever signerName is populated or updated by parent
  useEffect(() => {
    if (
      signerName &&
      signerName !== "Proprietário / Receptor" &&
      signerName !== "Owner / Recipient" &&
      signerName !== "Aluno / Servidor" &&
      signerName !== "Student / Staff"
    ) {
      setTypedName((prev) => (prev ? prev : signerName));
    }
  }, [signerName]);

  // Setup Canvas DPI, solid background, and drawing baseline
  const initCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const rect = canvas.getBoundingClientRect();
    const dpr = Math.max(typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1, 2);
    const width = rect.width > 0 ? rect.width : 400;
    const height = rect.height > 0 ? rect.height : 176;

    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);

    ctx.scale(dpr, dpr);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = penColorRef.current;
    ctx.lineWidth = penWidth;

    // Draw clean solid background
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);

    // Baseline guide line
    ctx.beginPath();
    ctx.strokeStyle = "#e2e8f0";
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);
    ctx.moveTo(20, height - 36);
    ctx.lineTo(width - 20, height - 36);
    ctx.stroke();
    ctx.setLineDash([]); // reset

    // Text hint
    ctx.font = "10px sans-serif";
    ctx.fillStyle = "#94a3b8";
    ctx.fillText(
      localize(
        languageRef.current,
        "Assine sobre a linha pontilhada (Toque ou Mouse)",
        "Sign above the dotted line (Touch or Mouse)"
      ),
      24,
      height - 20
    );

    // Save initial blank state
    try {
      const blankData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      strokeHistoryRef.current = [blankData];
      setStrokeHistory([blankData]);
    } catch (_) {
      strokeHistoryRef.current = [];
      setStrokeHistory([]);
    }

    setHasSignature(false);
    totalStrokesRef.current = 0;
  }, [penWidth]);

  // Render typed signature onto canvas (strictly separated from draw mode)
  const renderTypedSignature = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const rect = canvas.getBoundingClientRect();
    const dpr = Math.max(typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1, 2);
    const width = rect.width > 0 ? rect.width : 400;
    const height = rect.height > 0 ? rect.height : 176;

    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
    ctx.scale(dpr, dpr);

    // Clear background
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);

    // Draw baseline
    ctx.beginPath();
    ctx.strokeStyle = "#e2e8f0";
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);
    ctx.moveTo(20, height - 36);
    ctx.lineTo(width - 20, height - 36);
    ctx.stroke();
    ctx.setLineDash([]);

    const cleanText = typedName.trim();
    if (cleanText.length >= 2) {
      ctx.fillStyle = penColorRef.current;
      if (typedFont === "cursive") {
        ctx.font = "italic 36px 'Caveat', 'Great Vibes', 'Brush Script MT', cursive, sans-serif";
      } else if (typedFont === "serif") {
        ctx.font = "italic 26px Georgia, 'Times New Roman', serif";
      } else {
        ctx.font = "600 22px 'Poppins', system-ui, -apple-system, sans-serif";
      }
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(cleanText, width / 2, height / 2 - 6);

      ctx.font = "9px monospace";
      ctx.fillStyle = "#94a3b8";
      ctx.fillText(
        localize(
          languageRef.current,
          `Assinado digitalmente por ${cleanText}`,
          `Digitally signed by ${cleanText}`
        ),
        width / 2,
        height - 18
      );

      setHasSignature(true);
      try {
        const dataUrl = canvas.toDataURL("image/png");
        onSignatureCaptureRef.current(dataUrl, "TYPED_NAME");
      } catch (_) {}
    } else {
      setHasSignature(false);
      if (onClearRef.current) onClearRef.current();
    }
  }, [typedName, typedFont]);

  // Effect 1: Initialize canvas on mount and when switching to "draw" mode
  useEffect(() => {
    if (signatureMode === "draw") {
      initCanvas();
    }
  }, [signatureMode, initCanvas]);

  // Effect 2: Render typed signature when in "type" mode
  useEffect(() => {
    if (signatureMode === "type") {
      renderTypedSignature();
    }
  }, [signatureMode, renderTypedSignature]);

  // ResizeObserver: Handles container expansion (e.g. modal transitions) safely without wiping active drawings
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || typeof ResizeObserver === "undefined") return;

    let previousWidth = canvas.getBoundingClientRect().width;

    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const newWidth = entry.contentRect.width;
        // If initial mount occurred when modal was hidden (width === 0) and now is revealed
        if (previousWidth === 0 && newWidth > 0 && totalStrokesRef.current === 0) {
          previousWidth = newWidth;
          if (signatureMode === "draw") {
            initCanvas();
          } else {
            renderTypedSignature();
          }
        }
      }
    });

    observer.observe(canvas);
    return () => observer.disconnect();
  }, [signatureMode, initCanvas, renderTypedSignature]);

  // =========================================================================
  // Unified Pointer Events System (Mouse, Touch, Pen / Stylus)
  // =========================================================================

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (disabled || signatureMode !== "draw") return;

    // Single active pointer guard: ignore secondary touches/multitouch
    if (activePointerIdRef.current !== null && activePointerIdRef.current !== e.pointerId) {
      return;
    }

    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;

    activePointerIdRef.current = e.pointerId;
    isDrawingRef.current = true;
    pointsInStrokeRef.current = 1;

    // Capture pointer events even if cursor moves temporarily beyond canvas boundary
    if (typeof e.currentTarget.setPointerCapture === "function") {
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch (_) {}
    }

    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    lastPointRef.current = { x, y };

    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.strokeStyle = penColorRef.current;
    ctx.lineWidth = penWidth;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current || e.pointerId !== activePointerIdRef.current || disabled || signatureMode !== "draw") {
      return;
    }

    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;

    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    lastPointRef.current = { x, y };

    ctx.lineTo(x, y);
    ctx.stroke();

    pointsInStrokeRef.current += 1;
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current || e.pointerId !== activePointerIdRef.current) return;

    isDrawingRef.current = false;
    activePointerIdRef.current = null;

    if (typeof e.currentTarget.releasePointerCapture === "function") {
      try {
        if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch (_) {}
    }

    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;

    ctx.closePath();

    if (pointsInStrokeRef.current >= 1) {
      // Single tap / dot support for initials and punctuation
      if (pointsInStrokeRef.current === 1 && lastPointRef.current) {
        ctx.beginPath();
        ctx.arc(lastPointRef.current.x, lastPointRef.current.y, penWidth / 1.5, 0, Math.PI * 2);
        ctx.fillStyle = penColorRef.current;
        ctx.fill();
      }

      totalStrokesRef.current += 1;
      setHasSignature(true);

      try {
        const state = ctx.getImageData(0, 0, canvas.width, canvas.height);
        strokeHistoryRef.current.push(state);
        setStrokeHistory([...strokeHistoryRef.current]);
      } catch (_) {}

      try {
        const dataUrl = canvas.toDataURL("image/png");
        onSignatureCaptureRef.current(dataUrl, "DRAWN");
      } catch (_) {}
    }
    pointsInStrokeRef.current = 0;
  };

  const handlePointerCancel = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.pointerId !== activePointerIdRef.current) return;

    isDrawingRef.current = false;
    activePointerIdRef.current = null;

    if (typeof e.currentTarget.releasePointerCapture === "function") {
      try {
        if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch (_) {}
    }

    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;

    ctx.closePath();

    // Revert to last committed stroke in history if available
    if (strokeHistoryRef.current.length > 0) {
      try {
        const lastCommitted = strokeHistoryRef.current[strokeHistoryRef.current.length - 1];
        ctx.putImageData(lastCommitted, 0, 0);
      } catch (_) {}
    }
    pointsInStrokeRef.current = 0;
  };

  const handleClear = () => {
    initCanvas();
    if (onClearRef.current) onClearRef.current();
  };

  const handleUndo = () => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx || strokeHistoryRef.current.length <= 1) return;

    strokeHistoryRef.current.pop(); // Remove last recorded stroke
    const previousState = strokeHistoryRef.current[strokeHistoryRef.current.length - 1];

    try {
      ctx.putImageData(previousState, 0, 0);
    } catch (_) {}
    setStrokeHistory([...strokeHistoryRef.current]);

    if (strokeHistoryRef.current.length <= 1) {
      setHasSignature(false);
      totalStrokesRef.current = 0;
      if (onClearRef.current) onClearRef.current();
    } else {
      totalStrokesRef.current = Math.max(0, strokeHistoryRef.current.length - 1);
      try {
        const dataUrl = canvas.toDataURL("image/png");
        onSignatureCaptureRef.current(dataUrl, "DRAWN");
      } catch (_) {}
    }
  };

  const handlePenColorChange = (newColor: string) => {
    penColorRef.current = newColor;
    setPenColor(newColor);
    if (signatureMode === "type") {
      renderTypedSignature();
    }
    // In draw mode: existing drawn strokes are preserved; subsequent strokes use the new color!
  };

  const localizedBond =
    signerBond === "Aluno(a)"
      ? l("Aluno(a)", "Student")
      : translateUserRole(signerBond, language);

  return (
    <div className="space-y-3" role="group" aria-label={l("Área de assinatura digital", "Digital signature area")}>
      {/* Header & Mode Switch */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center space-x-2">
          <PenTool className="w-4 h-4 text-[#16845B] dark:text-emerald-400" aria-hidden="true" />
          <span className="text-xs font-bold text-[#172B2A] dark:text-slate-200">
            {l("Assinatura Digital de Recebimento", "Digital Receipt Signature")}
          </span>
        </div>

        <div className="flex items-center space-x-1 p-1 bg-[#F8FAFC] dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700">
          <button
            type="button"
            aria-pressed={signatureMode === "draw"}
            onClick={() => setSignatureMode("draw")}
            className={`px-2.5 py-1 text-xs font-semibold rounded-lg transition-all cursor-pointer focus-visible:ring-2 focus-visible:ring-[#16845B] ${
              signatureMode === "draw"
                ? "bg-white dark:bg-[#111827] text-[#16845B] dark:text-emerald-400 shadow-2xs"
                : "text-slate-600 dark:text-slate-300 hover:text-[#172B2A] dark:hover:text-white"
            }`}
          >
            ✍️ {l("Desenhar Traço", "Draw Stroke")}
          </button>
          <button
            type="button"
            aria-pressed={signatureMode === "type"}
            onClick={() => setSignatureMode("type")}
            className={`px-2.5 py-1 text-xs font-semibold rounded-lg transition-all cursor-pointer focus-visible:ring-2 focus-visible:ring-[#16845B] ${
              signatureMode === "type"
                ? "bg-white dark:bg-[#111827] text-[#16845B] dark:text-emerald-400 shadow-2xs"
                : "text-slate-600 dark:text-slate-300 hover:text-[#172B2A] dark:hover:text-white"
            }`}
          >
            ⌨️ {l("Digitar Nome", "Type Name")}
          </button>
        </div>
      </div>

      {/* Drawing / Typing Canvas Container */}
      <div className="relative border-2 border-dashed border-slate-300 dark:border-slate-700 hover:border-[#16845B] dark:hover:border-[#16845B] rounded-2xl overflow-hidden bg-white shadow-inner transition-colors">
        {signatureMode === "type" && (
          <div className="p-3 bg-[#F8FAFC] dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-700 flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[200px]">
              <label htmlFor="digital-signature-typed-name" className="sr-only">
                {l("Nome completo do receptor para assinatura digitada", "Recipient full name for typed signature")}
              </label>
              <input
                id="digital-signature-typed-name"
                type="text"
                value={typedName}
                onChange={(e) => setTypedName(e.target.value)}
                placeholder={l("Digite o nome completo do receptor...", "Type the recipient's full name...")}
                className="w-full p-2 text-xs font-semibold bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700 rounded-xl outline-none focus:ring-2 focus:ring-[#16845B]/40 focus:border-[#16845B] text-[#172B2A] dark:text-white"
              />
            </div>
            <select
              value={typedFont}
              onChange={(e) => setTypedFont(e.target.value as any)}
              aria-label={l("Estilo da assinatura digitada", "Typed signature style")}
              className="p-2 text-xs font-semibold bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700 rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-[#16845B]/40 focus:border-[#16845B] text-[#172B2A] dark:text-slate-200 cursor-pointer"
            >
              <option value="cursive">{l("Estilo Manuscrito (Caveat)", "Handwritten Style (Caveat)")}</option>
              <option value="serif">{l("Estilo Clássico (Serif)", "Classic Style (Serif)")}</option>
              <option value="sans">{l("Estilo Moderno (Sans)", "Modern Style (Sans)")}</option>
            </select>
          </div>
        )}

        <canvas
          ref={canvasRef}
          role="img"
          aria-label={
            signatureMode === "draw"
              ? l("Quadro para desenhar assinatura digital com mouse ou toque", "Canvas to draw digital signature using mouse or touch")
              : l("Prévia da assinatura digital digitada", "Typed digital signature preview")
          }
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerCancel}
          className={`w-full h-44 cursor-crosshair touch-none select-none block bg-white ${
            disabled ? "opacity-60 cursor-not-allowed" : ""
          }`}
          style={{ touchAction: "none" }}
        />

        {/* Floating Controls Bar */}
        <div className="absolute top-2 right-2 flex items-center space-x-1.5 bg-white/95 dark:bg-[#111827]/95 backdrop-blur-xs p-1 rounded-xl shadow-md border border-slate-200 dark:border-slate-700 z-10">
          {/* Color pickers */}
          <button
            type="button"
            title={l("Caneta Preta", "Black Pen")}
            aria-label={l("Caneta Preta", "Black Pen")}
            onClick={() => handlePenColorChange("#0f172a")}
            className={`w-5 h-5 rounded-full bg-slate-900 border-2 transition-transform cursor-pointer ${
              penColor === "#0f172a" ? "scale-110 border-[#16845B]" : "border-white"
            }`}
          />
          <button
            type="button"
            title={l("Caneta Azul Institucional", "Institutional Blue Pen")}
            aria-label={l("Caneta Azul Institucional", "Institutional Blue Pen")}
            onClick={() => handlePenColorChange("#0047AB")}
            className={`w-5 h-5 rounded-full bg-blue-700 border-2 transition-transform cursor-pointer ${
              penColor === "#0047AB" ? "scale-110 border-[#16845B]" : "border-white"
            }`}
          />
          <button
            type="button"
            title={l("Caneta Verde IFPR", "IFPR Green Pen")}
            aria-label={l("Caneta Verde IFPR", "IFPR Green Pen")}
            onClick={() => handlePenColorChange("#00843D")}
            className={`w-5 h-5 rounded-full bg-[#16845B] border-2 transition-transform cursor-pointer ${
              penColor === "#00843D" ? "scale-110 border-white" : "border-white"
            }`}
          />

          <div className="w-[1px] h-4 bg-slate-200 dark:bg-slate-700 mx-0.5" />

          {signatureMode === "draw" && (
            <>
              <button
                type="button"
                onClick={handleUndo}
                disabled={strokeHistory.length <= 1}
                title={l("Desfazer último traço", "Undo last stroke")}
                aria-label={l("Desfazer último traço", "Undo last stroke")}
                className="p-1 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-30 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>

              <button
                type="button"
                onClick={handleClear}
                title={l("Limpar assinatura", "Clear signature")}
                aria-label={l("Limpar assinatura", "Clear signature")}
                className="p-1 rounded-lg text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
              >
                <Eraser className="w-3.5 h-3.5" />
              </button>
            </>
          )}
        </div>

        {/* Bottom Signer Info Overlay */}
        <div className="p-2.5 bg-[#F8FAFC] dark:bg-slate-900/95 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-[10px] text-slate-600 dark:text-slate-400">
          <div className="flex items-center space-x-1.5 min-w-0">
            <span className="font-bold text-[#172B2A] dark:text-white truncate">
              {typedName || signerName || l("Proprietário / Receptor", "Owner / Recipient")}
            </span>
            <span>•</span>
            <span className="shrink-0">{localizedBond}</span>
            {signerEmail && (
              <>
                <span className="hidden sm:inline">•</span>
                <span className="hidden sm:inline truncate">{signerEmail}</span>
              </>
            )}
          </div>

          <div className="flex items-center space-x-1 font-semibold shrink-0">
            {hasSignature ? (
              <span className="text-[#16845B] dark:text-emerald-400 flex items-center gap-1">
                <Check className="w-3.5 h-3.5" /> {l("Assinatura válida", "Valid signature")}
              </span>
            ) : (
              <span className="text-amber-700 dark:text-amber-400 flex items-center gap-1">
                <AlertCircle className="w-3.5 h-3.5" />
                {signatureMode === "draw"
                  ? l("Aguardando desenho", "Awaiting signature")
                  : l("Digite o nome", "Type your name")}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Legal Declaration */}
      <div className="p-3 bg-[#EBF5F0]/70 dark:bg-emerald-950/30 border border-[#16845B]/20 dark:border-emerald-800/50 rounded-xl text-[11px] text-[#064E3B] dark:text-emerald-200 leading-snug flex items-start gap-2.5">
        <FileText className="w-4 h-4 text-[#16845B] dark:text-emerald-400 shrink-0 mt-0.5" />
        <div>
          <span className="font-bold">
            {l("Termo de Devolução e Recebimento Oficial:", "Official Return & Receipt Statement:")}
          </span>
          <p className="mt-0.5 text-slate-600 dark:text-slate-300">
            {l(
              "Declaro ter recebido o pertence correspondente na Seção de Apoio ao Estudante (SEBAC) / Guarita do IFPR Campus Ivaiporã em perfeitas condições, conferido mediante documento.",
              "I declare that I received the corresponding item at the Student Support Office (SEBAC) / Gatehouse of IFPR Ivaiporã Campus in proper condition, verified with identification."
            )}
          </p>
        </div>
      </div>
    </div>
  );
};
