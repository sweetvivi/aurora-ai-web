/**
 * OrbitCameraControl.tsx
 *
 * 3D orbit camera control using Three.js (@react-three/fiber).
 * Provides proper 3D visualization with draggable control spheres on orbit arcs.
 *
 * Coordinate System:
 * - X axis: right (red)
 * - Y axis: up (green)
 * - Z axis: toward viewer (blue)
 */

import React, { useRef, useState, useCallback, useMemo, Suspense, useEffect, useLayoutEffect } from 'react';
import { Canvas, useThree, useFrame } from '@react-three/fiber';
import {
    Grid,
    Line,
    Sphere,
    Box,
} from '@react-three/drei';
import * as THREE from 'three';
import { resolveMediaUrl } from '../../services/apiClient';

// ============================================================================
// TYPES
// ============================================================================

interface OrbitCameraControlProps {
    imageUrl: string;
    rotation: number;           // theta: -90 to 90 degrees (horizontal)
    tilt: number;               // phi: -45 to 90 degrees (vertical)
    zoom: number;               // Not used
    onRotationChange: (value: number) => void;
    onTiltChange: (value: number) => void;
    onZoomChange: (value: number) => void;
}

interface SceneProps {
    imageUrl: string;
    rotation: number;
    tilt: number;
    onRotationChange: (value: number) => void;
    onTiltChange: (value: number) => void;
}

// ============================================================================
// CONSTANTS
// ============================================================================

// 水平（旋转）弧半径
const ORBIT_RADIUS = 2.0;
// 垂直（俯仰）弧半径：比水平弧略大，
// 否则 rotation=0 / tilt=0 时两个控制球会叠在同一个点上，旋转球被俯仰球完全遮住抓不到。
const TILT_ORBIT_RADIUS = 2.5;
const SPHERE_SIZE = 0.17;
// 放大的不可见抓取球，方便鼠标/手指命中
const GRAB_RADIUS = SPHERE_SIZE * 1.7;
const ARC_TUBE_RADIUS = 0.04;
// 拖动灵敏度：指针每移动 1 个 NDC（约半个画布宽/高）对应的角度
const ROTATION_DEG_PER_NDC = 90;
const TILT_DEG_PER_NDC = 70;

// 预览相机：外框球半径（覆盖两条弧、控制球与图片），按画布宽高比自动算距离
const SCENE_RADIUS = 2.95;
const CAMERA_TARGET = new THREE.Vector3(0, 0.82, 0);
const CAMERA_DIR = new THREE.Vector3(0.46, 0.42, 0.78).normalize();
const CAMERA_FOV = 45;

// ============================================================================
// HELPER FUNCTIONS
// ============================================================================

/**
 * Generate points for a half-circle arc on XZ plane
 */
const generateHorizontalArcPoints = (radius: number, segments: number = 64): THREE.Vector3[] => {
    const points: THREE.Vector3[] = [];
    for (let i = 0; i <= segments; i++) {
        const theta = (i / segments) * Math.PI - Math.PI / 2; // -90° to +90°
        points.push(new THREE.Vector3(
            radius * Math.sin(theta),
            0,
            radius * Math.cos(theta)
        ));
    }
    return points;
};

/**
 * Generate points for a quarter-arc on ZY plane (vertical)
 */
const generateVerticalArcPoints = (radius: number, segments: number = 32): THREE.Vector3[] => {
    const points: THREE.Vector3[] = [];
    // From -45° to +90° (135° range)
    for (let i = 0; i <= segments; i++) {
        const phi = ((i / segments) * 135 - 45) * (Math.PI / 180);
        points.push(new THREE.Vector3(
            0,
            radius * Math.sin(phi),
            radius * Math.cos(phi)
        ));
    }
    return points;
};

/**
 * Get position on horizontal arc for given theta
 */
const getHorizontalPosition = (theta: number, radius: number): THREE.Vector3 => {
    const rad = theta * (Math.PI / 180);
    return new THREE.Vector3(
        radius * Math.sin(rad),
        0,
        radius * Math.cos(rad)
    );
};

/**
 * Get position on vertical arc for given phi
 */
const getVerticalPosition = (phi: number, radius: number): THREE.Vector3 => {
    const rad = phi * (Math.PI / 180);
    return new THREE.Vector3(
        0,
        radius * Math.sin(rad),
        radius * Math.cos(rad)
    );
};

// ============================================================================
// CAMERA RIG
// 让预览相机始终把整个场景装进画布，避免相机贴太近导致近端控制球出框/抓不到
// ============================================================================

const CameraRig: React.FC = () => {
    const { camera, size } = useThree();

    useLayoutEffect(() => {
        const perspective = camera as THREE.PerspectiveCamera;
        const aspect = Math.max(size.width, 1) / Math.max(size.height, 1);
        const halfFov = (perspective.fov * Math.PI) / 360;

        // 垂直方向刚好装下场景所需的距离 / 水平方向所需的距离，取较大者
        const distanceV = SCENE_RADIUS / Math.tan(halfFov);
        const distanceH = SCENE_RADIUS / (Math.tan(halfFov) * aspect);
        const distance = Math.max(distanceV, distanceH) * 1.06; // 留一点边距

        perspective.position.copy(CAMERA_DIR.clone().multiplyScalar(distance).add(CAMERA_TARGET));
        perspective.near = Math.max(distance * 0.05, 0.1);
        perspective.far = distance * 6;
        perspective.lookAt(CAMERA_TARGET);
        perspective.updateProjectionMatrix();
    }, [camera, size.width, size.height]);

    return null;
};

// ============================================================================
// IMAGE PLANE COMPONENT
// ============================================================================

const ImagePlane: React.FC<{ imageUrl: string }> = ({ imageUrl }) => {
    // Frame height in world units; width follows the source image aspect ratio
    const frameHeight = 1.7;
    const [texture, setTexture] = useState<THREE.Texture | null>(null);
    const [aspect, setAspect] = useState(1);

    useEffect(() => {
        if (!imageUrl) return;

        let loaded: THREE.Texture | null = null;
        let cancelled = false;
        const loader = new THREE.TextureLoader();
        loader.crossOrigin = 'anonymous';

        // 受保护地址（/api/...）需要先换成带 Bearer 的 blob URL，否则贴图会加载失败、图片框变全黑
        resolveMediaUrl(imageUrl)
            .then((src) => {
                if (cancelled || !src) return;
                loader.load(
                    src,
                    (loadedTexture) => {
                        if (cancelled) {
                            loadedTexture.dispose();
                            return;
                        }
                        loaded = loadedTexture;
                        // Set filters for sharper texture rendering
                        loadedTexture.minFilter = THREE.LinearFilter;
                        loadedTexture.magFilter = THREE.LinearFilter;
                        loadedTexture.generateMipmaps = false;
                        loadedTexture.colorSpace = THREE.SRGBColorSpace;
                        const image = loadedTexture.image as { width?: number; height?: number } | undefined;
                        if (image?.width && image?.height) {
                            setAspect(image.width / image.height);
                        }
                        setTexture(loadedTexture);
                    },
                    undefined,
                    (error) => {
                        console.error('Failed to load image texture:', error);
                    }
                );
            })
            .catch((error) => {
                console.error('Failed to resolve image url:', error);
            });

        return () => {
            cancelled = true;
            loaded?.dispose();
        };
    }, [imageUrl]);

    // Keep the frame a sensible size for very tall / very wide sources
    const frameWidth = Math.min(Math.max(frameHeight * aspect, 0.55), 2.4);

    return (
        // Image frame standing on XZ plane, bottom edge at y=0
        <group position={[0, frameHeight / 2, 0]}>
            {/* Image block with texture */}
            <mesh position={[0, 0, 0]}>
                <planeGeometry args={[frameWidth, frameHeight]} />
                {texture ? (
                    <meshBasicMaterial map={texture} />
                ) : (
                    <meshStandardMaterial color="#1a1a1a" />
                )}
            </mesh>
        </group>
    );
};

// ============================================================================
// DRAGGABLE SPHERE COMPONENT
// Uses direct mesh manipulation during drag to avoid React state jitter
// ============================================================================

// Shared ref type for live angle updates during drag
interface LiveAnglesRef {
    rotation: number;
    tilt: number;
}

interface DraggableSphereProps {
    position: THREE.Vector3;
    radius: number;              // Orbit radius this control moves along
    color: string;
    type: 'rotation' | 'tilt';
    liveAngles: React.MutableRefObject<LiveAnglesRef>; // Shared ref for real-time updates
    onDragEnd: (type: 'rotation' | 'tilt', angle: number) => void;  // Final commit on release
    isDragging: boolean;
    setDragging: (type: 'rotation' | 'tilt' | null) => void;
}

const DraggableSphere: React.FC<DraggableSphereProps> = ({
    position,
    radius,
    color,
    type,
    liveAngles,
    onDragEnd,
    isDragging,
    setDragging
}) => {
    const groupRef = useRef<THREE.Group>(null);
    const { gl, pointer } = useThree();

    // Store the current angle during drag (not in React state to avoid re-renders)
    const currentAngle = useRef<number>(0);
    // Track the initial angle when drag starts
    const initialAngle = useRef<number>(0);
    // Track previous dragging state to detect drag-end transition
    const wasDragging = useRef<boolean>(false);
    // 按下时的指针位置与起始角度：拖动按「屏幕相对位移」换算角度
    const dragStart = useRef<{ px: number; py: number; angle: number }>({ px: 0, py: 0, angle: 0 });

    // Initialize angle from position prop
    useEffect(() => {
        if (type === 'rotation') {
            initialAngle.current = Math.atan2(position.x, position.z) * (180 / Math.PI);
        } else {
            initialAngle.current = Math.atan2(position.y, position.z) * (180 / Math.PI);
        }
        currentAngle.current = initialAngle.current;
    }, [position, type]);

    const handlePointerDown = useCallback((e: any) => {
        e.stopPropagation();
        setDragging(type);

        // 记录起点：角度用指针位移换算，不再用「射线与平面交点」。
        // 原来那种绝对映射在弧线近端（视线几乎与地面平行）会剧烈跳变，
        // 球一按就被甩到 -90°/-45° 的极限，用户感觉「抓不住、调不动」。
        const canvasEl = gl.domElement as HTMLCanvasElement;
        const rect = canvasEl.getBoundingClientRect();
        const startX = ((e.clientX - rect.left) / Math.max(rect.width, 1)) * 2 - 1;
        const startY = -(((e.clientY - rect.top) / Math.max(rect.height, 1)) * 2) + 1;
        dragStart.current = {
            px: startX,
            py: startY,
            angle: type === 'rotation' ? liveAngles.current.rotation : liveAngles.current.tilt,
        };
        (gl.domElement as HTMLElement).style.cursor = 'grabbing';
    }, [type, setDragging, gl, pointer, liveAngles]);

    // Direct group position update during drag - bypasses React entirely
    useFrame(() => {
        if (!groupRef.current) return;

        if (isDragging) {
            const dx = pointer.x - dragStart.current.px;
            const dy = pointer.y - dragStart.current.py;
            const delta = type === 'rotation' ? dx * ROTATION_DEG_PER_NDC : dy * TILT_DEG_PER_NDC;

            let degrees: number;
            if (type === 'rotation') {
                degrees = Math.max(-90, Math.min(90, dragStart.current.angle + delta));
            } else {
                degrees = Math.max(-45, Math.min(90, dragStart.current.angle + delta));
            }

            // Calculate constrained position on the arc
            const rad = degrees * (Math.PI / 180);
            const newPos = type === 'rotation'
                ? new THREE.Vector3(radius * Math.sin(rad), 0, radius * Math.cos(rad))
                : new THREE.Vector3(0, radius * Math.sin(rad), radius * Math.cos(rad));

            // Store current angle for final commit
            currentAngle.current = degrees;

            // Directly update group position - NO React state update for ball!
            groupRef.current.position.copy(newPos);

            // Update shared ref for camera indicator (NO state update!)
            if (type === 'rotation') {
                liveAngles.current.rotation = degrees;
            } else {
                liveAngles.current.tilt = degrees;
            }
            wasDragging.current = true;
        } else {
            // When not dragging, only sync position from props if NOT just released from drag
            // This prevents flash from stale props during state update cycle
            // The liveAngles already has the correct position, so we calculate from that
            const currentRotation = liveAngles.current.rotation;
            const currentTilt = liveAngles.current.tilt;

            if (type === 'rotation') {
                const rad = currentRotation * (Math.PI / 180);
                groupRef.current.position.set(
                    radius * Math.sin(rad),
                    0,
                    radius * Math.cos(rad)
                );
            } else {
                const rad = currentTilt * (Math.PI / 180);
                groupRef.current.position.set(
                    0,
                    radius * Math.sin(rad),
                    radius * Math.cos(rad)
                );
            }

            // Only commit on transition from dragging to not-dragging
            if (wasDragging.current) {
                wasDragging.current = false;
                onDragEnd(type, Math.round(currentAngle.current));
            }
        }
    });

    return (
        <group ref={groupRef} position={position}>
            {/* Invisible, larger grab target so the ball is easy to catch */}
            <mesh
                onPointerDown={handlePointerDown}
                onPointerOver={() => {
                    (gl.domElement as HTMLElement).style.cursor = 'grab';
                }}
                onPointerOut={() => {
                    if (!isDragging) {
                        (gl.domElement as HTMLElement).style.cursor = 'auto';
                    }
                }}
            >
                <sphereGeometry args={[GRAB_RADIUS, 16, 16]} />
                <meshBasicMaterial transparent opacity={0} depthWrite={false} />
            </mesh>

            {/* Visible ball */}
            <Sphere
                args={[isDragging ? SPHERE_SIZE * 1.2 : SPHERE_SIZE, 32, 32]}
                raycast={() => null}
            >
                <meshStandardMaterial
                    color={color}
                    emissive={color}
                    emissiveIntensity={0.3}
                />
            </Sphere>
        </group>
    );
};

// ============================================================================
// CAMERA INDICATOR
// Uses direct mesh manipulation for smooth updates during drag
// ============================================================================

interface CameraIndicatorProps {
    rotation: number;
    tilt: number;
    liveAngles: React.MutableRefObject<LiveAnglesRef>;
    isDragging: boolean;
}

const CameraIndicator: React.FC<CameraIndicatorProps> = ({ rotation, tilt, liveAngles, isDragging }) => {
    const groupRef = useRef<THREE.Group>(null);

    // Calculate position from angles
    const calculatePosition = (rot: number, t: number): THREE.Vector3 => {
        const thetaRad = rot * (Math.PI / 180);
        const phiRad = t * (Math.PI / 180);
        const r = ORBIT_RADIUS * 0.7;
        return new THREE.Vector3(
            r * Math.cos(phiRad) * Math.sin(thetaRad),
            r * Math.sin(phiRad) + 0.5,
            r * Math.cos(phiRad) * Math.cos(thetaRad)
        );
    };

    // Calculate look rotation from position
    const calculateLookRotation = (pos: THREE.Vector3): THREE.Euler => {
        const euler = new THREE.Euler();
        const matrix = new THREE.Matrix4().lookAt(pos, new THREE.Vector3(0, 0.8, 0), new THREE.Vector3(0, 1, 0));
        euler.setFromRotationMatrix(matrix);
        return euler;
    };

    // Direct update - always read from liveAngles ref (always up-to-date)
    useFrame(() => {
        if (!groupRef.current) return;

        // Always use liveAngles - it's synced with props when not dragging
        const currentRotation = liveAngles.current.rotation;
        const currentTilt = liveAngles.current.tilt;

        const pos = calculatePosition(currentRotation, currentTilt);
        const lookRot = calculateLookRotation(pos);

        groupRef.current.position.copy(pos);
        groupRef.current.rotation.copy(lookRot);
    });

    // Initial position from props
    const initialPosition = useMemo(() => calculatePosition(rotation, tilt), [rotation, tilt]);
    const initialRotation = useMemo(() => calculateLookRotation(initialPosition), [initialPosition]);

    return (
        <group ref={groupRef} position={initialPosition} rotation={initialRotation}>
            {/* Camera body */}
            <Box args={[0.3, 0.22, 0.17]} position={[0, 0, 0]}>
                <meshStandardMaterial color="#4a5568" />
            </Box>
            {/* Lens - facing toward image (negative Z in local space) */}
            <Box args={[0.09, 0.14, 0.09]} position={[0, 0, -0.12]}>
                <meshStandardMaterial color="#2d3748" />
            </Box>
            {/* Yellow indicator - front of camera facing image */}
            <Sphere args={[0.1, 16, 16]} position={[0, 0, -0.19]}>
                <meshStandardMaterial color="#fbbf24" emissive="#fbbf24" emissiveIntensity={0.5} />
            </Sphere>
        </group>
    );
};

// ============================================================================
// DASHED GUIDE LINE (camera to image center)
// Uses direct updates from liveAngles ref for smooth real-time movement
// ============================================================================

interface DashedGuideLineProps {
    liveAngles: React.MutableRefObject<LiveAnglesRef>;
}

const DashedGuideLine: React.FC<DashedGuideLineProps> = ({ liveAngles }) => {
    const lineRef = useRef<any>(null);

    // Calculate camera position from angles
    const calculateCameraPosition = (rot: number, t: number): THREE.Vector3 => {
        const thetaRad = rot * (Math.PI / 180);
        const phiRad = t * (Math.PI / 180);
        const r = ORBIT_RADIUS * 0.7;
        return new THREE.Vector3(
            r * Math.cos(phiRad) * Math.sin(thetaRad),
            r * Math.sin(phiRad) + 0.5,
            r * Math.cos(phiRad) * Math.cos(thetaRad)
        );
    };

    const imageCenter = useMemo(() => new THREE.Vector3(0, 0.8, 0), []);

    // Update line points every frame using setPositions for Line2
    useFrame(() => {
        if (!lineRef.current) return;

        const cameraPos = calculateCameraPosition(liveAngles.current.rotation, liveAngles.current.tilt);

        // Line2 from drei uses setPositions method
        if (lineRef.current.geometry && lineRef.current.geometry.setPositions) {
            lineRef.current.geometry.setPositions([
                cameraPos.x, cameraPos.y, cameraPos.z,
                imageCenter.x, imageCenter.y, imageCenter.z
            ]);
        }
    });

    // Initial position
    const initialPos = useMemo(() => calculateCameraPosition(
        liveAngles.current.rotation,
        liveAngles.current.tilt
    ), []);

    return (
        <Line
            ref={lineRef}
            points={[initialPos, imageCenter]}
            color="#fbbf24"
            lineWidth={1}
            dashed
            dashSize={0.1}
            gapSize={0.08}
            opacity={0.5}
            transparent
        />
    );
};

// ============================================================================
// MAIN 3D SCENE
// ============================================================================

const Scene: React.FC<SceneProps> = ({
    imageUrl,
    rotation,
    tilt,
    onRotationChange,
    onTiltChange
}) => {
    const [dragging, setDragging] = useState<'rotation' | 'tilt' | null>(null);
    const { gl } = useThree();

    // Shared ref for live angle updates during drag (no React state updates!)
    // Initialize with props, will be updated by DraggableSphere during drag
    const liveAngles = useRef<LiveAnglesRef>({ rotation, tilt });

    // Sync liveAngles with props ONLY when props change from external source (e.g., Reset button)
    // Use a ref to track if we're in a post-drag state to avoid overwriting with stale values
    const wasJustDragging = useRef(false);

    useEffect(() => {
        if (dragging) {
            wasJustDragging.current = true;
        }
    }, [dragging]);

    useEffect(() => {
        // Only sync from props if we weren't just dragging
        // (to avoid overwriting with stale values during the state update cycle)
        if (!dragging && !wasJustDragging.current) {
            liveAngles.current.rotation = rotation;
            liveAngles.current.tilt = tilt;
        }
        // After props update from onDragEnd, reset the flag
        if (!dragging && wasJustDragging.current) {
            wasJustDragging.current = false;
        }
    }, [rotation, tilt, dragging]);

    // Handle pointer up globally
    React.useEffect(() => {
        const handlePointerUp = () => {
            if (dragging) {
                setDragging(null);
                (gl.domElement as HTMLElement).style.cursor = 'auto';
            }
        };

        window.addEventListener('pointerup', handlePointerUp);
        return () => window.removeEventListener('pointerup', handlePointerUp);
    }, [dragging, gl]);

    // Generate arc points
    const horizontalArcPoints = useMemo(() => generateHorizontalArcPoints(ORBIT_RADIUS), []);
    const verticalArcPoints = useMemo(() => generateVerticalArcPoints(TILT_ORBIT_RADIUS), []);

    // Control sphere positions (tilt arc sits on a slightly larger radius)
    const horizontalSpherePos = useMemo(() => getHorizontalPosition(rotation, ORBIT_RADIUS), [rotation]);
    const verticalSpherePos = useMemo(() => getVerticalPosition(tilt, TILT_ORBIT_RADIUS), [tilt]);

    const handleDragEnd = useCallback((type: 'rotation' | 'tilt', angle: number) => {
        if (type === 'rotation') {
            onRotationChange(angle);
        } else {
            onTiltChange(angle);
        }
    }, [onRotationChange, onTiltChange]);

    return (
        <>
            {/* Fit the preview camera to the canvas size */}
            <CameraRig />

            {/* Lighting */}
            <ambientLight intensity={0.6} />
            <directionalLight position={[5, 10, 5]} intensity={0.8} />
            <pointLight position={[-3, 5, 3]} intensity={0.4} />

            {/* Grid floor - subtle thin lines like HuggingFace */}
            <Grid
                args={[12, 12]}
                cellSize={0.25}
                cellThickness={0.3}
                cellColor="#3a4a5a"
                sectionSize={2}
                sectionThickness={0.5}
                sectionColor="#4a5a6a"
                fadeDistance={20}
                fadeStrength={1.5}
                position={[0, -0.01, 0]}
            />

            {/* Horizontal orbit arc (green/cyan) on XZ plane */}
            <Line
                points={horizontalArcPoints}
                color="#22c55e"
                lineWidth={4}
            />

            {/* Vertical orbit arc (pink) on ZY plane */}
            <Line
                points={verticalArcPoints}
                color="#ec4899"
                lineWidth={4}
            />

            {/* Image plane */}
            <Suspense fallback={null}>
                {imageUrl && <ImagePlane imageUrl={imageUrl} />}
            </Suspense>

            {/* Cyan control sphere (rotation) on horizontal arc */}
            <DraggableSphere
                position={horizontalSpherePos}
                radius={ORBIT_RADIUS}
                color="#22d3ee"
                type="rotation"
                liveAngles={liveAngles}
                onDragEnd={handleDragEnd}
                isDragging={dragging === 'rotation'}
                setDragging={setDragging}
            />

            {/* Pink control sphere (tilt) on vertical arc */}
            <DraggableSphere
                position={verticalSpherePos}
                radius={TILT_ORBIT_RADIUS}
                color="#ec4899"
                type="tilt"
                liveAngles={liveAngles}
                onDragEnd={handleDragEnd}
                isDragging={dragging === 'tilt'}
                setDragging={setDragging}
            />

            {/* Camera indicator */}
            <CameraIndicator
                rotation={rotation}
                tilt={tilt}
                liveAngles={liveAngles}
                isDragging={dragging !== null}
            />

            {/* Dashed line from camera to image center */}
            <DashedGuideLine liveAngles={liveAngles} />
        </>
    );
};

// ============================================================================
// MAIN COMPONENT
// ============================================================================

export const OrbitCameraControl: React.FC<OrbitCameraControlProps> = ({
    imageUrl,
    rotation,
    tilt,
    onRotationChange,
    onTiltChange,
}) => {
    // Status text
    const statusText = useMemo(() => {
        const parts: string[] = [];

        if (rotation !== 0) {
            const dir = rotation > 0 ? '右转' : '左转';
            parts.push(`${dir} ${Math.abs(rotation)}°`);
        }

        if (tilt > 10) {
            parts.push("俯视");
        } else if (tilt < -10) {
            parts.push("仰视");
        }

        return parts.length > 0 ? parts.join(' + ') : '无镜头移动';
    }, [rotation, tilt]);

    // R3F（react-use-measure）在面板「动态挂载」时偶发测不到首次布局尺寸：
    // 渲染器因此不会初始化，canvas 缓冲区停留在默认 300x150，整个 3D 区域一片空白。
    // 这里在挂载后持续几次强制重测，直到 canvas 缓冲区与容器尺寸一致为止。
    const canvasBoxRef = useRef<HTMLDivElement>(null);
    useEffect(() => {
        const box = canvasBoxRef.current;
        if (!box) return;
        let tries = 0;
        let timer = 0;

        const kick = () => {
            const canvas = box.querySelector('canvas');
            const ready = canvas
                && canvas.width > 300
                && Math.abs(canvas.width - box.clientWidth * (window.devicePixelRatio || 1)) < 4;
            if (ready || tries > 12) {
                window.clearInterval(timer);
                return;
            }
            tries += 1;
            window.dispatchEvent(new Event('resize'));
            // 再抖一下容器尺寸，逼 R3F 自己的 ResizeObserver 回调一次
            if (tries % 3 === 0 && box.clientHeight > 0) {
                box.style.height = `${box.clientHeight - 1}px`;
                requestAnimationFrame(() => {
                    box.style.height = '';
                });
            }
        };

        timer = window.setInterval(kick, 150);
        return () => window.clearInterval(timer);
    }, []);

    return (
        <div className="w-full flex flex-col gap-2">
            {/* Legend */}
            <div className="flex items-center gap-4 text-xs">
                <div className="flex items-center gap-1.5">
                    <div className="w-2.5 h-2.5 rounded-full bg-green-400" />
                    <span className="text-neutral-400">旋转（↔）</span>
                </div>
                <div className="flex items-center gap-1.5">
                    <div className="w-2.5 h-2.5 rounded-full bg-pink-400" />
                    <span className="text-neutral-400">垂直俯仰（↕）</span>
                </div>
            </div>

            {/* Three.js Canvas */}
            <div ref={canvasBoxRef} className="w-full h-[340px] rounded-xl overflow-hidden bg-[#1a1a2e] border border-neutral-800">
                <Canvas
                    camera={{
                        position: [4, 3.2, 5],
                        fov: CAMERA_FOV,
                        near: 0.1,
                        far: 100
                    }}
                    gl={{ antialias: true }}
                >
                    <color attach="background" args={['#1a1a2e']} />
                    <Scene
                        imageUrl={imageUrl}
                        rotation={rotation}
                        tilt={tilt}
                        onRotationChange={onRotationChange}
                        onTiltChange={onTiltChange}
                    />
                </Canvas>
            </div>

            {/* Status text */}
            <div className="flex justify-center">
                <div className="px-4 py-1.5 rounded-lg bg-[#1a1a2e] border border-green-500/50 text-cyan-400 text-sm">
                    {statusText}
                </div>
            </div>
        </div>
    );
};

export default OrbitCameraControl;
