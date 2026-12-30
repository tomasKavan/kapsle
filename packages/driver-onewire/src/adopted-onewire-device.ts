/** What `store` keeps of one adopted device, under `adopted.<ROM id>` (16 §5). */
export interface AdoptedOnewireDevice {
  readonly label?: string | undefined;
  /** By attribute; an absent one takes the default of its feature (16 §4). */
  readonly endpoints?:
    | Readonly<
        Record<
          string,
          {
            readonly enabled?: boolean | undefined;
            readonly scanFactor?: number | undefined;
          }
        >
      >
    | undefined;
}

/** The arguments of `CALL <driver>:store` (16 §5.1). */
export interface OnewireStoreArgs extends AdoptedOnewireDevice {
  readonly romId: string;
}

/** The arguments of `CALL <driver>:remove` (16 §5.1). */
export interface OnewireRemoveArgs {
  readonly romId: string;
}
