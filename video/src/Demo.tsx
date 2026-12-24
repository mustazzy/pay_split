import React from "react";
import {
  AbsoluteFill,
  Easing,
  Img,
  Sequence,
  interpolate,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import { FPS, sceneFrames, scenes, totalFrames, type Scene } from "./scenes";

const NAVY = "#0F324A";
const BLUE = "#33A7F5";

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

const Emblem: React.FC<{ size?: number }> = ({ size = 30 }) => (
  <div
    style={{
      width: size,
      height: size,
      borderRadius: size * 0.3,
      background: BLUE,
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      color: "#fff",
      fontWeight: 800,
      fontSize: size * 0.55,
      flexShrink: 0,
    }}
  >
    P
  </div>
);

const Header: React.FC = () => {
  const frame = useCurrentFrame();
  const progress = clamp(frame / totalFrames, 0, 1);
  return (
    <div
      style={{
        position: "absolute",
        top: 0,
        left: 0,
        right: 0,
        height: 66,
        padding: "0 40px",
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        background: "rgba(9, 26, 39, 0.72)",
        borderBottom: "1px solid rgba(255,255,255,0.1)",
        zIndex: 10,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
        <Emblem size={28} />
        <span style={{ fontSize: 20, fontWeight: 700, letterSpacing: -0.2 }}>PaySplit</span>
      </div>
      <div
        style={{
          position: "absolute",
          left: 0,
          bottom: -1,
          height: 3,
          width: `${progress * 100}%`,
          background: BLUE,
        }}
      />
    </div>
  );
};

const FadeIn: React.FC<{ children: React.ReactNode; delay?: number }> = ({
  children,
  delay = 0,
}) => {
  const frame = useCurrentFrame();
  const opacity = interpolate(frame - delay, [0, 14], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const translateY = interpolate(frame - delay, [0, 14], [16, 0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: Easing.out(Easing.cubic),
  });
  return <div style={{ opacity, transform: `translateY(${translateY}px)` }}>{children}</div>;
};

const ScreenshotFrame: React.FC<{ scene: Scene }> = ({ scene }) => {
  const frame = useCurrentFrame();
  const { durationInFrames } = useVideoConfig();
  const windowWidth = 1060;
  const windowHeight = 436;
  const width = scene.width ?? 1280;
  const height = scene.height ?? 720;
  const scale = windowWidth / width;
  const scaledHeight = height * scale;
  const progress = clamp(frame / Math.max(durationInFrames - 1, 1), 0, 1);
  const maxPan = Math.max(0, scaledHeight - windowHeight);
  const panY = -progress * maxPan;
  const fitY = scaledHeight < windowHeight ? (windowHeight - scaledHeight) / 2 : 0;

  return (
    <div
      style={{
        position: "absolute",
        top: 96,
        left: (1280 - windowWidth) / 2,
        width: windowWidth,
        height: windowHeight,
        borderRadius: 18,
        overflow: "hidden",
        background: "#fff",
        boxShadow: "0 30px 70px rgba(0,0,0,0.35)",
        border: "1px solid rgba(255,255,255,0.2)",
      }}
    >
      <Img
        src={staticFile(`screens/${scene.image}`)}
        style={{
          width: windowWidth,
          height: scaledHeight,
          display: "block",
          transform: `translateY(${panY + fitY}px)`,
        }}
      />
    </div>
  );
};

const MobileFrame: React.FC<{ scene: Scene }> = ({ scene }) => {
  const frame = useCurrentFrame();
  const { durationInFrames } = useVideoConfig();
  const progress = clamp(frame / Math.max(durationInFrames - 1, 1), 0, 1);
  const images = scene.images ?? [];
  return (
    <div
      style={{
        position: "absolute",
        top: 92,
        left: 0,
        right: 0,
        display: "flex",
        justifyContent: "center",
        gap: 28,
      }}
    >
      {images.map((image, index) => {
        const phoneWidth = 214;
        const phoneHeight = 430;
        const scale = phoneWidth / 320;
        const scaledHeight = 6625 * scale;
        const maxPan = 1500;
        return (
          <div
            key={image}
            style={{
              width: phoneWidth + 16,
              height: phoneHeight + 16,
              padding: 8,
              borderRadius: 26,
              background: "#0a1b28",
              border: "1px solid rgba(255,255,255,0.22)",
              boxShadow: "0 24px 50px rgba(0,0,0,0.35)",
              overflow: "hidden",
            }}
          >
            <div
              style={{
                width: phoneWidth,
                height: phoneHeight,
                borderRadius: 18,
                overflow: "hidden",
                background: "#fff",
              }}
            >
              <Img
                src={staticFile(`screens/${image}`)}
                style={{
                  width: phoneWidth,
                  height: scaledHeight,
                  display: "block",
                  transform: `translateY(${-progress * maxPan}px)`,
                }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
};

const Caption: React.FC<{ scene: Scene }> = ({ scene }) => (
  <div
    style={{
      position: "absolute",
      left: 110,
      right: 110,
      top: 556,
      color: "#fff",
    }}
  >
    <FadeIn>
      <div style={{ display: "flex", alignItems: "center", gap: 14, marginBottom: 8 }}>
        {scene.step ? (
          <span
            style={{
              fontSize: 15,
              fontWeight: 700,
              letterSpacing: 1,
              color: "#06121b",
              background: BLUE,
              borderRadius: 999,
              padding: "5px 12px",
            }}
          >
            {scene.step}
          </span>
        ) : null}
        <span style={{ fontSize: 30, fontWeight: 700, letterSpacing: -0.4 }}>{scene.title}</span>
      </div>
    </FadeIn>
    <FadeIn delay={6}>
      <div style={{ fontSize: 19, lineHeight: 1.45, color: "rgba(255,255,255,0.82)" }}>
        {scene.description}
      </div>
    </FadeIn>
  </div>
);

const TextScene: React.FC<{ scene: Scene }> = ({ scene }) => {
  const frame = useCurrentFrame();
  const { durationInFrames } = useVideoConfig();
  const scale = interpolate(frame, [0, durationInFrames], [1.015, 1], {
    extrapolateRight: "clamp",
    easing: Easing.out(Easing.cubic),
  });
  return (
    <div
      style={{
        position: "absolute",
        inset: 66,
        display: "flex",
        flexDirection: "column",
        justifyContent: "center",
        padding: "0 120px",
        transform: `scale(${scale})`,
      }}
    >
      <FadeIn>
        <div style={{ fontSize: 18, fontWeight: 700, letterSpacing: 3, color: BLUE }}>
          PAYSPLIT
        </div>
      </FadeIn>
      <FadeIn delay={4}>
        <div
          style={{
            fontSize: 58,
            fontWeight: 800,
            letterSpacing: -1.5,
            marginTop: 12,
            lineHeight: 1.08,
          }}
        >
          {scene.title}
        </div>
      </FadeIn>
      <FadeIn delay={8}>
        <div style={{ fontSize: 26, color: "rgba(255,255,255,0.78)", marginTop: 14 }}>
          {scene.description}
        </div>
      </FadeIn>
      <div style={{ marginTop: 34, display: "flex", flexDirection: "column", gap: 14 }}>
        {(scene.bullets ?? []).map((bullet, index) => (
          <FadeIn key={bullet} delay={14 + index * 8}>
            <div style={{ display: "flex", alignItems: "flex-start", gap: 14 }}>
              <span
                style={{
                  width: 10,
                  height: 10,
                  borderRadius: 999,
                  background: BLUE,
                  marginTop: 9,
                  flexShrink: 0,
                }}
              />
              <span style={{ fontSize: 22, lineHeight: 1.45, color: "rgba(255,255,255,0.9)" }}>
                {bullet}
              </span>
            </div>
          </FadeIn>
        ))}
      </div>
    </div>
  );
};

const SceneView: React.FC<{ scene: Scene }> = ({ scene }) => {
  if (scene.kind === "text") {
    return <TextScene scene={scene} />;
  }
  return (
    <>
      {scene.kind === "mobile" ? <MobileFrame scene={scene} /> : <ScreenshotFrame scene={scene} />}
      <Caption scene={scene} />
    </>
  );
};

export const PaySplitDemo: React.FC = () => {
  const offsets = scenes.map((scene, index) =>
    scenes.slice(0, index).reduce((sum, item) => sum + sceneFrames(item), 0),
  );
  return (
    <AbsoluteFill
      style={{
        background: `radial-gradient(1000px 560px at 78% -8%, #1c4d6e 0%, ${NAVY} 56%, #081824 100%)`,
        color: "#fff",
        fontFamily: "Inter, 'Helvetica Neue', Arial, sans-serif",
      }}
    >
      <Header />
      {scenes.map((scene, index) => (
        <Sequence
          key={scene.id}
          from={offsets[index]}
          durationInFrames={sceneFrames(scene)}
          layout="none"
        >
          <SceneView scene={scene} />
        </Sequence>
      ))}
      <div
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          bottom: 0,
          height: 4,
          background: `linear-gradient(90deg, ${BLUE}, transparent)`,
          opacity: 0.35,
        }}
      />
      <div
        style={{
          position: "absolute",
          right: 40,
          bottom: 22,
          fontSize: 13,
          color: "rgba(255,255,255,0.45)",
          letterSpacing: 0.4,
        }}
      >
        PaySplit demo · {FPS} fps
      </div>
    </AbsoluteFill>
  );
};

export const DEMO_FPS = FPS;
export const DEMO_DURATION = totalFrames;
