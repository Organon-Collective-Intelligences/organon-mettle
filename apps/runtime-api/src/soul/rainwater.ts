import { z } from "zod";
import type { Capability } from "@organon/runtime";

const input = z.strictObject({
  catchmentSquareMetres: z.number().positive().max(10_000),
  rainfallMillimetres: z.number().nonnegative().max(1_000),
});

export const rainwaterVolume: Capability = {
  name: "soil-garden.rainwater-volume",
  sideEffect: false,
  input,
  discovery: {
    kind: "tool",
    companion: "soil-garden",
    description: "Calculate the theoretical litres of rain landing on a roof or another measured catchment in one event. Supply the peer's surface area in square metres and rainfall in millimetres.",
  },
  async execute(value) {
    const { catchmentSquareMetres, rainfallMillimetres } = input.parse(value);
    const litres = catchmentSquareMetres * rainfallMillimetres;
    return {
      status: "complete",
      text: `Estimated rainfall volume on the catchment: ${Number(litres.toPrecision(8))} litres (${catchmentSquareMetres} m² × ${rainfallMillimetres} mm).`,
      sourceRefs: [],
      uncertainty: ["This is the volume before collection losses, overflow or diversion. Actual usable water depends on the site and collection setup."],
    };
  },
};
