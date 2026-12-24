import React from "react";
import { Composition } from "remotion";
import { DEMO_DURATION, DEMO_FPS, PaySplitDemo } from "./Demo";

export const RemotionRoot: React.FC = () => (
  <Composition
    id="PaySplitDemo"
    component={PaySplitDemo}
    durationInFrames={DEMO_DURATION}
    fps={DEMO_FPS}
    width={1280}
    height={720}
  />
);
