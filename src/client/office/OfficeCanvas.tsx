/**
 * Componente React que monta a cena Pixi do escritório dentro de um container
 * absoluto que preenche o pai. Compatível com React StrictMode: a cena é
 * destruída por completo no cleanup e recriada a cada montagem.
 */
import { useEffect, useRef, type JSX } from 'react';
import type { AgentSnapshot, SourceId } from '../../shared/types';
import { OfficeScene } from './OfficeScene';

export interface OfficeCanvasProps {
  agents: AgentSnapshot[];
  selectedAgentId: string | null;
  onSelectAgent: (id: string | null) => void;
  followSelected: boolean;
  sourceId: SourceId;
}

export default function OfficeCanvas(props: OfficeCanvasProps): JSX.Element {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<OfficeScene | null>(null);
  const propsRef = useRef(props);
  propsRef.current = props;

  // Montagem / desmontagem da cena (uma única vez por montagem).
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return undefined;

    const scene = new OfficeScene(host, {
      onSelectAgent: (id) => propsRef.current.onSelectAgent(id),
    });
    sceneRef.current = scene;
    let cancelled = false;

    scene
      .init()
      .then(() => {
        if (cancelled || sceneRef.current !== scene) return;
        // `agents`, `sourceId`, `selectedAgentId` e `followSelected` já foram
        // repassados pelos efeitos abaixo (que rodam antes do init terminar);
        // reaplicar valores capturados aqui poderia sobrescrever props mais novas.
        scene.setSelected(propsRef.current.selectedAgentId);
        scene.setFollow(propsRef.current.followSelected);
      })
      .catch((error: unknown) => {
        if (!cancelled) console.error('[OfficeCanvas] falha ao iniciar a cena', error);
      });

    return () => {
      cancelled = true;
      if (sceneRef.current === scene) sceneRef.current = null;
      scene.destroy();
    };
  }, []);

  // Agentes: reconciliação a cada atualização do snapshot.
  useEffect(() => {
    sceneRef.current?.setAgents(props.agents);
  }, [props.agents]);

  useEffect(() => {
    sceneRef.current?.setSelected(props.selectedAgentId);
  }, [props.selectedAgentId]);

  useEffect(() => {
    sceneRef.current?.setFollow(props.followSelected);
  }, [props.followSelected]);

  // Troca de fonte: limpa o estado dos agentes e recomeça com a lista atual.
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    scene.setSource(props.sourceId);
    scene.setAgents(propsRef.current.agents);
  }, [props.sourceId]);

  return (
    <div
      ref={hostRef}
      className="office-canvas-host"
      style={{ position: 'absolute', inset: 0, overflow: 'hidden' }}
    />
  );
}
