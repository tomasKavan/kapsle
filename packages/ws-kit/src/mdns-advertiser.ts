/** The multicast side of a listener. */
export interface MdnsAdvertiser {
  /**
   * Advertises `_kapsle._tcp` on `port` (33 §8).
   *
   * @returns withdraws the advertisement
   */
  advertise(port: number, txt: Readonly<Record<string, string>>): Promise<() => Promise<void>>;
}
