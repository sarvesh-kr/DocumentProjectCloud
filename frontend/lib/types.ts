export type ExtractionRegion = {
  label: string;
  page_number: number;
  x: number;
  y: number;
  width: number;
  height: number;
  kind: string;
  render_width?: number;
  render_height?: number;
  pdf_width?: number;
  pdf_height?: number;
};

export type Template = {
  id: string;
  name: string;
  description?: string;
  regions: ExtractionRegion[];
  created_at: string;
  updated_at: string;
};

export type FormField = {
  id: string;
  label: string;
  name: string;
  type: FormFieldType;
  x: number;
  y: number;
  width: number;
  height: number;
  required: boolean;
  readOnly: boolean;
  showLabel: boolean;
  labelPosition: "top" | "left" | "right" | "bottom" | "none";
  labelGap: number;
  labelOffsetX: number;
  labelOffsetY: number;
  placeholder?: string;
  defaultValue?: string;
  webhookUrl?: string;
  maxLength?: number;
  labelFontSize: number;
  inputFontSize: number;
  borderWidth: number;
  borderColor: string;
  backgroundColor: string;
  textColor: string;
  options: FormFieldOption[];
};

export type FormFieldType =
  | "text"
  | "password"
  | "textarea"
  | "number"
  | "email"
  | "tel"
  | "url"
  | "date"
  | "time"
  | "checkbox"
  | "radio"
  | "select"
  | "signature"
  | "image"
  | "submit"
  | "reset";

export type FormFieldOption = {
  id: string;
  label: string;
  value: string;
};

export type SignPayload = {
  signer_name: string;
  use_digital_signature?: boolean;
  typed_signature?: string;
  signature_image_base64?: string;
  reason?: string;
  location?: string;
  position: {
    page_number: number;
    x: number;
    y: number;
    width: number;
    height: number;
  };
  cert_pfx_path?: string;
  cert_pfx_password?: string;
  certificate_id?: string;
  show_signature_message?: boolean;
};
