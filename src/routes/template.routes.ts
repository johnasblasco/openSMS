import { Router } from 'express'
import { authenticate } from '../middleware/auth.middleware.js'
import { deleteTemplate, listTemplates, saveTemplate } from '../controllers/template.controller.js'

const router = Router()
router.use(authenticate)
router.get('/', listTemplates)
router.post('/', saveTemplate)
router.put('/:id', saveTemplate)
router.delete('/:id', deleteTemplate)
export default router
