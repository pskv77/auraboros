import crypto from 'node:crypto';

/**
 * Создает инструмент для LLM, который позволяет искать в графе знаний.
 * @param {any} bridge - мост для общения с Python
 */
export function createGraphSearchTool(bridge) {
  return {
    name: 'search_knowledge_graph',
    label: 'Поиск в графе знаний',
    description: 'Ищет понятия и связи в графе знаний ученика по ключевому слову. Используй, если нужно вспомнить, что ученик изучал ранее.',
    parameters: {
      type: 'object',
      properties: {
        query: { 
          type: 'string', 
          description: 'Ключевое слово или название (например, "градиент")' 
        }
      },
      required: ['query']
    },
    execute: async (/** @type {{ query: string }} */ { query }) => {
      return new Promise((resolve, reject) => {
        const requestId = crypto.randomUUID();
        
        /** @param {any} event */
        const handler = (event) => {
          if (event.type === 'search_graph_result' && event.id === requestId) {
            bridge.off('message', handler);
            if (event.error) reject(new Error(event.error));
            else resolve(JSON.stringify(event.data));
          }
        };
        
        bridge.on('message', handler);
        
        bridge.send({ type: 'search_graph', id: requestId, query });
      });
    }
  };
}