/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_DATA_MODE?: 'mock' | 'live' | 'replay';
  readonly VITE_API_BASE_URL?: string;
  readonly VITE_SIMULATOR_URL?: string;
  readonly VITE_DENSITY_UNITS?: 'people_per_cell' | 'ppm2';
  /** Crowd density ONNX model served from public/ (default /models/model.onnx). */
  readonly VITE_MODEL_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
