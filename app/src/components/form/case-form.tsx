"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Loader2Icon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Controller, useForm, useWatch, type Resolver } from "react-hook-form";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  buildCaseFormSchema,
  CASE_TYPES,
  CATEGORIES,
  FORM_MESSAGES,
  REASONS_BY_TYPE,
  caseTypeLabel,
  categoryLabel,
  reasonLabel,
  type ApiError,
  type CaseForm as CaseFormOutput,
  type CaseFormInput,
  type CaseType,
  type OrderItem,
  type OrderResponse,
} from "@/shared";
import { cn } from "cn";
import { checkImageFile } from "./image-check";
import { ImageField } from "./image-field";
import { computeMismatches, formatMismatch } from "./mismatch";
import { OrderSummary } from "./order-summary";

const PAGE_ERROR = "Nie udało się zapisać sprawy. Spróbuj ponownie.";
const ORDER_LOAD_ERROR = "Nie udało się wczytać zamówienia. Spróbuj ponownie.";
const ORDER_ID_INVALID = "Podaj dodatnią liczbę całkowitą";

/** Fields that stay empty until the user chooses; the shared enum/date errors for "empty" are replaced with the Polish required message. */
const REQUIRED_KEYS = ["caseType", "category", "purchaseDate", "reasonCategory"] as const;
const FORM_FIELDS = [
  "caseType",
  "orderId",
  "productId",
  "category",
  "modelName",
  "purchaseDate",
  "reasonCategory",
  "description",
] as const;
type FormField = (typeof FORM_FIELDS)[number];

const nativeSelectClass =
  "h-8 w-full rounded-lg border border-input bg-transparent px-2.5 text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-destructive md:text-sm";

interface PickedItem {
  productId: number;
  category: string;
  modelName: string;
  purchaseDate: string;
}

type OrderState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "error" }
  | { status: "loaded"; data: OrderResponse };

function Field({ id, label, error, children }: { id: string; label: string; error?: string; children: ReactNode }) {
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {error ? (
        <p id={`${id}-error`} className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export function CaseForm({ businessDate }: { businessDate: string }) {
  const router = useRouter();
  const schema = useMemo(() => buildCaseFormSchema(businessDate), [businessDate]);
  const baseResolver = useMemo(() => zodResolver(schema), [schema]);

  const resolver = useCallback<Resolver<CaseFormInput, unknown, CaseFormOutput>>(
    async (values, context, options) => {
      const result = await baseResolver(values, context, options);
      const errors = result.errors as Record<string, { message?: string } | undefined> | undefined;
      if (errors) {
        for (const key of REQUIRED_KEYS) {
          const value = values[key];
          if (errors[key] && (value === undefined || value === "")) errors[key] = { ...errors[key], message: FORM_MESSAGES.required };
        }
      }
      return result;
    },
    [baseResolver],
  );

  const {
    register,
    control,
    handleSubmit,
    setValue,
    setError,
    clearErrors,
    getValues,
    formState: { errors },
  } = useForm<CaseFormInput, unknown, CaseFormOutput>({
    resolver,
    mode: "onSubmit",
    defaultValues: {
      caseType: undefined,
      orderId: "",
      productId: undefined,
      category: "",
      modelName: "",
      purchaseDate: "",
      reasonCategory: "",
      description: "",
    } as unknown as CaseFormInput,
  });

  const [orderState, setOrderState] = useState<OrderState>({ status: "idle" });
  const [picked, setPicked] = useState<PickedItem | null>(null);
  const [image, setImageState] = useState<{ file: File; url: string } | null>(null);
  const imageUrlRef = useRef<string | null>(null);
  const [imageError, setImageError] = useState<string | null>(null);
  const [pageError, setPageError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const submissionId = useRef<string | null>(null);
  const submitLock = useRef(false);
  const lookupKey = useRef<string | null>(null);

  const caseType = useWatch({ control, name: "caseType" }) as CaseType | undefined;
  const [category, modelName, purchaseDate] = useWatch({ control, name: ["category", "modelName", "purchaseDate"] }) as [string, string, string];
  const mismatches = picked ? computeMismatches({ category, modelName, purchaseDate }, picked) : [];
  const reasons = caseType ? REASONS_BY_TYPE[caseType] : [];

  // ---- order lookup -------------------------------------------------------

  const resetOrder = () => {
    lookupKey.current = null;
    setOrderState({ status: "idle" });
    setPicked(null);
    setValue("productId", undefined);
    clearErrors("orderId");
  };

  const lookupOrder = async (raw: string) => {
    const key = raw.trim();
    if (key === "") return;
    if (!/^[1-9]\d*$/.test(key)) {
      setError("orderId", { type: "manual", message: ORDER_ID_INVALID });
      return;
    }
    if (lookupKey.current === key) return;
    lookupKey.current = key;
    setOrderState({ status: "loading" });
    clearErrors("orderId");
    try {
      const response = await fetch(`/api/orders/${key}`);
      if (lookupKey.current !== key) return; // the user edited the number meanwhile
      if (response.ok) {
        setOrderState({ status: "loaded", data: (await response.json()) as OrderResponse });
        return;
      }
      const body = (await response.json().catch(() => null)) as ApiError | null;
      if (response.status === 404) {
        setOrderState({ status: "error" });
        setError("orderId", { type: "manual", message: body?.error.message ?? FORM_MESSAGES.orderNotFound(key) });
        return;
      }
      throw new Error(`order lookup failed: ${response.status}`);
    } catch {
      if (lookupKey.current !== key) return;
      lookupKey.current = null; // allow a retry with "Wczytaj"
      setOrderState({ status: "error" });
      setError("orderId", { type: "manual", message: ORDER_LOAD_ERROR });
    }
  };

  const pickItem = (item: OrderItem, orderDate: string) => {
    setPicked({ productId: item.productId, category: item.category, modelName: item.name, purchaseDate: orderDate });
    setValue("productId", item.productId);
    setValue("category", item.category, { shouldValidate: true });
    setValue("modelName", item.name, { shouldValidate: true });
    setValue("purchaseDate", orderDate, { shouldValidate: true });
  };

  // ---- image --------------------------------------------------------------

  const replaceImage = (file: File | null) => {
    if (imageUrlRef.current) URL.revokeObjectURL(imageUrlRef.current);
    const url = file ? URL.createObjectURL(file) : null;
    imageUrlRef.current = url;
    setImageState(file && url ? { file, url } : null);
  };

  // Revoke the thumbnail URL on unmount.
  useEffect(
    () => () => {
      if (imageUrlRef.current) URL.revokeObjectURL(imageUrlRef.current);
    },
    [],
  );

  const selectImage = async (file: File) => {
    const problem = await checkImageFile(file);
    if (problem) {
      replaceImage(null);
      setImageError(problem);
      return;
    }
    replaceImage(file);
    setImageError(null);
  };

  // ---- submit -------------------------------------------------------------

  const send = async (values: CaseFormOutput) => {
    if (!image) {
      setImageError(FORM_MESSAGES.imageRequired);
      return false;
    }
    setSubmitting(true);
    setPageError(null);
    submissionId.current ??= crypto.randomUUID();
    const body = new FormData();
    for (const field of FORM_FIELDS) {
      const value = values[field as keyof CaseFormOutput];
      if (value !== undefined && value !== null) body.append(field, String(value));
    }
    body.append("image", image.file);
    body.append("submissionId", submissionId.current);

    try {
      const response = await fetch("/api/cases", { method: "POST", body });
      if (response.status === 201 || response.status === 200) {
        const { caseId } = (await response.json()) as { caseId: string };
        router.push(`/cases/${caseId}`);
        return true;
      }
      const err = (await response.json().catch(() => null)) as ApiError | null;
      if (response.status === 400 && err?.error.fieldErrors) {
        let mapped = false;
        for (const [field, message] of Object.entries(err.error.fieldErrors)) {
          if (field === "image") {
            setImageError(message);
            mapped = true;
          } else if ((FORM_FIELDS as readonly string[]).includes(field)) {
            setError(field as FormField, { type: "server", message });
            mapped = true;
          }
        }
        if (!mapped) setPageError(PAGE_ERROR);
      } else if (response.status === 413 || response.status === 415) {
        setImageError(err?.error.message ?? (response.status === 413 ? FORM_MESSAGES.imageTooLarge : FORM_MESSAGES.imageFormat));
      } else {
        setPageError(PAGE_ERROR);
      }
    } catch {
      setPageError(PAGE_ERROR);
    }
    return false;
  };

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitLock.current || orderState.status === "error" || orderState.status === "loading") return;
    submitLock.current = true; // synchronous: a second click while validation is pending is ignored (AC-12)
    let navigated = false;
    try {
      await handleSubmit(
        async (values) => {
          navigated = await send(values);
        },
        () => {
          if (!image) setImageError((current) => current ?? FORM_MESSAGES.imageRequired);
        },
      )();
    } finally {
      setSubmitting(false);
      if (!navigated) submitLock.current = false;
    }
  };

  const orderIdRegistration = register("orderId");
  const orderError = errors.orderId?.message as string | undefined;
  const submitBlocked = submitting || orderState.status === "error" || orderState.status === "loading";

  return (
    <form onSubmit={onSubmit} noValidate className="mx-auto max-w-[640px] space-y-6">
      {pageError ? (
        <Alert variant="destructive">
          <AlertDescription>{pageError}</AlertDescription>
        </Alert>
      ) : null}

      <div className="space-y-2">
        <span id="case-type-label" className="text-sm leading-none font-medium">
          Typ sprawy
        </span>
        <Controller
          control={control}
          name="caseType"
          render={({ field }) => (
            <ToggleGroup
              aria-labelledby="case-type-label"
              value={field.value ? [field.value] : []}
              onValueChange={(next: string[]) => {
                const chosen = next[0] as CaseType | undefined;
                if (!chosen || chosen === field.value) return;
                field.onChange(chosen);
                setValue("reasonCategory", "" as unknown as CaseFormInput["reasonCategory"]);
                clearErrors(["reasonCategory", "description"]);
              }}
              variant="outline"
              spacing={0}
            >
              {CASE_TYPES.map((type) => (
                <ToggleGroupItem
                  key={type}
                  value={type}
                  className="h-10 px-6 text-base aria-pressed:bg-[#C7431C] aria-pressed:text-white"
                >
                  {caseTypeLabel(type)}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          )}
        />
        {errors.caseType?.message ? <p className="text-sm text-destructive">{errors.caseType.message as string}</p> : null}
      </div>

      <div className="space-y-2">
        <Label htmlFor="orderId">Numer zamówienia</Label>
        <div className="flex gap-2">
          <Input
            id="orderId"
            inputMode="numeric"
            placeholder="np. 4868 (opcjonalnie)"
            aria-invalid={orderError ? true : undefined}
            aria-describedby={orderError ? "orderId-error" : undefined}
            {...orderIdRegistration}
            onChange={(event) => {
              void orderIdRegistration.onChange(event);
              if (event.target.value.trim() !== lookupKey.current) resetOrder();
            }}
            onBlur={(event) => {
              void orderIdRegistration.onBlur(event);
              void lookupOrder(event.target.value);
            }}
          />
          <Button
            type="button"
            variant="brand-secondary"
            disabled={orderState.status === "loading"}
            onClick={() => void lookupOrder(String(getValues("orderId") ?? ""))}
          >
            {orderState.status === "loading" ? <Loader2Icon className="animate-spin" aria-hidden /> : null}
            Wczytaj
          </Button>
        </div>
        {orderError ? (
          <p id="orderId-error" className="text-sm text-destructive">
            {orderError}
          </p>
        ) : null}
      </div>

      {orderState.status === "loaded" ? (
        <OrderSummary
          data={orderState.data}
          pickedProductId={picked?.productId ?? null}
          onPick={(item) => pickItem(item, orderState.data.order.orderDate)}
        />
      ) : null}

      <Field id="category" label="Kategoria sprzętu" error={errors.category?.message as string | undefined}>
        <select
          id="category"
          className={nativeSelectClass}
          aria-invalid={errors.category ? true : undefined}
          {...register("category")}
        >
          <option value="">Wybierz kategorię</option>
          {CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {categoryLabel(c)}
            </option>
          ))}
        </select>
      </Field>

      <Field id="modelName" label="Model" error={errors.modelName?.message as string | undefined}>
        <Input id="modelName" aria-invalid={errors.modelName ? true : undefined} {...register("modelName")} />
      </Field>

      <Field id="purchaseDate" label="Data zakupu" error={errors.purchaseDate?.message as string | undefined}>
        <Input id="purchaseDate" type="date" aria-invalid={errors.purchaseDate ? true : undefined} {...register("purchaseDate")} />
      </Field>

      <Field id="reasonCategory" label="Przyczyna" error={errors.reasonCategory?.message as string | undefined}>
        <select
          id="reasonCategory"
          className={nativeSelectClass}
          aria-invalid={errors.reasonCategory ? true : undefined}
          disabled={!caseType}
          {...register("reasonCategory")}
        >
          <option value="">{caseType ? "Wybierz przyczynę" : "Najpierw wybierz typ sprawy"}</option>
          {reasons.map((r) => (
            <option key={r} value={r}>
              {reasonLabel(r)}
            </option>
          ))}
        </select>
      </Field>

      <Field
        id="description"
        label={caseType === "complaint" ? "Opis (wymagane)" : "Opis"}
        error={errors.description?.message as string | undefined}
      >
        <Textarea id="description" rows={4} aria-invalid={errors.description ? true : undefined} {...register("description")} />
      </Field>

      <ImageField file={image?.file ?? null} previewUrl={image?.url ?? null} error={imageError} disabled={submitting} onSelect={(file) => void selectImage(file)} />

      {mismatches.length > 0 ? (
        <div
          role="status"
          data-testid="mismatch-warning"
          className={cn("space-y-1 rounded-lg border border-[#C7431C] bg-[#FFF2EE] px-4 py-3 text-sm text-[#262626]")}
        >
          <p className="font-semibold">Dane formularza różnią się od zamówienia:</p>
          <ul className="list-disc pl-5">
            {mismatches.map((m) => (
              <li key={m.field}>{formatMismatch(m)}</li>
            ))}
          </ul>
        </div>
      ) : null}

      <Button type="submit" variant="brand" disabled={submitBlocked} aria-busy={submitting}>
        {submitting ? <Loader2Icon className="animate-spin" aria-hidden /> : null}
        Analizuj sprawę
      </Button>
    </form>
  );
}
